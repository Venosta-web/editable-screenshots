import { byPosition, type EmbeddingNote, type Embeds } from './embeds';
import { parentPath } from './files';
import { imageTextSections, noteEmbeds } from './imageText';
import type { NoteEmbed, NotesPort } from './notes';
import { isInOriginalsFolder, originalPaths, screenshotForFrames, screenshotForOriginal } from './store/layout';
import type { CollectionInspection, ScreenshotStore } from './store/store';

export type CollectionScope = 'note' | 'folder' | 'vault';
export type CollectionFilter = 'all' | 'missing' | 'outside' | 'unused' | 'shared' | 'pending' | 'reversible' | 'older'
  | 'unchecked' | 'outdated' | 'versions' | 'reviewVersions';

export interface CollectionItem extends CollectionInspection {
  path: string;
  /** Finished file's modification time. Age is a search criterion only. */
  modified: number;
  pending: boolean;
  /** Across the vault, even when viewing only the current note. */
  total: number;
  notes: number;
  /** Only the occurrences in scope. */
  locations: EmbeddingNote[];
}

export function matchesFilter(item: CollectionItem, filter: CollectionFilter, before?: number): boolean {
  switch (filter) {
    case 'all': return true;
    case 'missing': return item.status === 'missing';
    case 'shared': return item.notes > 1;
    case 'unused': return item.total === 0;
    case 'outdated': return !!item.outdated;
    case 'versions': return !!item.versionCount;
    case 'reviewVersions': return !!item.reviewVersions;
    case 'older': return before !== undefined && item.modified < before;
    default: return item[filter];
  }
}

export function searchCollection(items: CollectionItem[], search: string, filter: CollectionFilter = 'all',
  before?: number): CollectionItem[] {
  const query = search.trim().toLowerCase();
  return items.filter(item => matchesFilter(item, filter, before) && (!query || item.path.toLowerCase().includes(query)
    || item.locations.some(({ note }) => note.toLowerCase().includes(query))));
}

interface NoteIndex {
  occurrences: Map<string, NoteEmbed[]>;
  pending?: Set<string>;
}

/** One pass over note metadata, rather than a vault-wide backlink query for each image. */
export class ScreenshotCollection {
  private readonly links = new Map<string, NoteIndex>();
  private readonly statuses = new Map<string, CollectionInspection>();

  constructor(
    private readonly notes: Pick<NotesPort, 'markdownNotes' | 'embedsIn' | 'liveText' | 'read'>,
    private readonly embeds: Pick<Embeds, 'screenshotFor'>,
    private readonly store: Pick<ScreenshotStore, 'isScreenshot' | 'inspectForCollection'>,
    readonly originalsFolder: string,
    private readonly modified: (path: string) => number,
  ) {}

  invalidate(path: string, structural = false): void {
    if (isInOriginalsFolder(path, this.originalsFolder)) {
      // One marks file can correspond to several extensions. A Frame change affects its sequence.
      const parent = parentPath(path);
      if (parent.endsWith('.frames')) this.statuses.delete(screenshotForFrames(path));
      else if (parent.endsWith('.versions')) this.statuses.delete(screenshotForOriginal(parent.slice(0, -'.versions'.length)));
      else if (path.endsWith('.json')) {
        for (const image of this.statuses.keys()) {
          if (originalPaths(image, this.originalsFolder).marks === path) this.statuses.delete(image);
        }
      } else this.statuses.delete(screenshotForOriginal(path));
      return;
    }
    // Adding or moving a file may change what even an unchanged short link resolves to.
    if (structural) this.links.clear();
    else this.links.delete(path);
    this.statuses.delete(path);
  }

  private inNote(note: string, text?: string): NoteIndex {
    const cached = this.links.get(note);
    if (cached && text === undefined) return cached;
    const occurrences = new Map<string, NoteEmbed[]>();
    const source = text === undefined ? this.notes.embedsIn(note).sort(byPosition) : noteEmbeds(text.split('\n'));
    for (const embed of source) {
      const path = this.embeds.screenshotFor(embed.link, note);
      if (!path) continue;
      const group = occurrences.get(path) ?? [];
      group.push(embed);
      occurrences.set(path, group);
    }
    // Unsaved positions must never outlive the source editor.
    const index = { occurrences };
    if (text === undefined) this.links.set(note, index);
    return index;
  }

  /** This plugin's pending markers are Markdown comments, absent from Obsidian's embed metadata. */
  private async pendingIn(note: string, index: NoteIndex, text?: string): Promise<void> {
    if (!index.occurrences.size || index.pending) return;
    const source = text ?? await this.notes.read(note);
    const pending = new Set<string>();
    if (source.includes('image-text-pending:')) {
      // Use the indexer's association with the embed above the marker. An orphan is not pending.
      const sections = imageTextSections(source, link => this.embeds.screenshotFor(link, note));
      for (const [path, section] of sections) if (section.pending) pending.add(path);
    }
    index.pending = pending;
  }

  async scan(files: readonly string[], active: string | null, scope: CollectionScope, signal: AbortSignal,
    progress: (done: number, total: number) => void, pause: () => Promise<void>): Promise<CollectionItem[]> {
    if (signal.aborted || (scope !== 'vault' && !active) || (scope === 'note' && !active?.endsWith('.md'))) return [];
    const folder = parentPath(active ?? '');
    const inFolder = (path: string) => !folder || path.startsWith(folder + '/');
    const items = new Map<string, CollectionItem>();
    const include = (path: string) => {
      const item: CollectionItem = items.get(path) ?? {
        path, total: 0, notes: 0, locations: [], status: 'unknown', modified: this.modified(path),
        pending: false, outside: false, reversible: false, unchecked: false,
      };
      items.set(path, item);
      return item;
    };
    const notes = this.notes.markdownNotes().filter(note => note !== active).sort();
    // Visit the active note first so note scope follows document order, including unsaved edits.
    if (active?.endsWith('.md')) notes.unshift(active);
    for (const [index, note] of notes.entries()) {
      if (index && index % 64 === 0) await pause();
      if (signal.aborted) return [];
      const here = scope === 'vault' || (scope === 'note' ? note === active : inFolder(note));
      const text = note === active ? this.notes.liveText?.(note) : undefined;
      const entry = this.inNote(note, text);
      if (here) {
        // Never read unrelated notes for a narrower scope. Retry unreadable notes next time.
        await this.pendingIn(note, entry, text).catch(() => undefined);
        if (signal.aborted) return [];
      }
      for (const [path, occurrences] of entry.occurrences) {
        if (!here && scope === 'note' && !items.has(path)) continue;
        const item = include(path);
        item.total += occurrences.length;
        item.notes++;
        if (here) {
          item.locations.push({ note, occurrences });
          if (!entry.pending) item.unchecked = true;
          else if (entry.pending.has(path)) item.pending = true;
        }
      }
    }
    if (scope !== 'note') {
      for (const path of files) {
        if (this.store.isScreenshot(path) && (scope === 'vault' || inFolder(path))) include(path);
      }
    }
    const rows = [...items.values()].filter(item => scope !== 'folder' || item.locations.length || inFolder(item.path));
    if (scope !== 'note') rows.sort((a, b) => a.path.localeCompare(b.path));
    // Keep adapter work bounded and yield even if every result is already in memory.
    for (let i = 0; i < rows.length; i += 8) {
      if (signal.aborted) return [];
      if (i % 128 === 0) {
        progress(i, rows.length);
        await pause();
        if (signal.aborted) return [];
      }
      await Promise.all(rows.slice(i, i + 8).map(async item => {
        try {
          const record = this.statuses.get(item.path) ?? await this.store.inspectForCollection(item.path, signal);
          if (signal.aborted) return;
          Object.assign(item, record, { unchecked: item.unchecked || record.unchecked });
          if (!record.unchecked) this.statuses.set(item.path, record);
        } catch {
          // Unreadable records aren't evidence of a missing Original. Retry on the next scan.
          item.unchecked = true;
        }
      }));
    }
    return signal.aborted ? [] : rows;
  }
}
