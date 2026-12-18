import { byPosition, type EmbeddingNote, type Embeds } from './embeds';
import { parentPath } from './files';
import { noteEmbeds } from './imageText';
import type { NoteEmbed, NotesPort } from './notes';
import { isInOriginalsFolder, originalPaths, screenshotForFrames, screenshotForOriginal } from './store/layout';
import type { ScreenshotStore } from './store/store';

export type CollectionScope = 'note' | 'folder' | 'vault';
type OriginalStatus = Awaited<ReturnType<ScreenshotStore['originalStatus']>>;

export interface CollectionItem {
  path: string;
  status: OriginalStatus | 'unknown';
  /** Across the vault, even when viewing only the current note. */
  total: number;
  notes: number;
  /** Only the occurrences in scope. */
  locations: EmbeddingNote[];
}

export function searchCollection(items: CollectionItem[], search: string): CollectionItem[] {
  const query = search.trim().toLowerCase();
  if (!query) return items;
  return items.filter(item => item.path.toLowerCase().includes(query)
    || item.locations.some(({ note }) => note.toLowerCase().includes(query)));
}

/** One pass over note metadata, rather than a vault-wide backlink query for each image. */
export class ScreenshotCollection {
  private readonly links = new Map<string, Map<string, NoteEmbed[]>>();
  private readonly statuses = new Map<string, OriginalStatus>();

  constructor(
    private readonly notes: Pick<NotesPort, 'markdownNotes' | 'embedsIn' | 'liveText'>,
    private readonly embeds: Pick<Embeds, 'screenshotFor'>,
    private readonly store: Pick<ScreenshotStore, 'isScreenshot' | 'originalStatus'>,
    readonly originalsFolder: string,
  ) {}

  invalidate(path: string, structural = false): void {
    if (isInOriginalsFolder(path, this.originalsFolder)) {
      // One marks file can correspond to several extensions. A Frame change affects its sequence.
      const parent = parentPath(path);
      if (parent.endsWith('.frames')) this.statuses.delete(screenshotForFrames(path));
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

  private inNote(note: string, active: string | null): Map<string, NoteEmbed[]> {
    const text = note === active ? this.notes.liveText?.(note) : undefined;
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
    if (text === undefined) this.links.set(note, occurrences);
    return occurrences;
  }

  async scan(files: readonly string[], active: string | null, scope: CollectionScope, signal: AbortSignal,
    progress: (done: number, total: number) => void, pause: () => Promise<void>): Promise<CollectionItem[]> {
    if (signal.aborted || (scope !== 'vault' && !active) || (scope === 'note' && !active?.endsWith('.md'))) return [];
    const folder = parentPath(active ?? '');
    const inFolder = (path: string) => !folder || path.startsWith(folder + '/');
    const items = new Map<string, CollectionItem>();
    const include = (path: string) => {
      const item = items.get(path) ?? { path, total: 0, notes: 0, locations: [], status: 'unknown' };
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
      for (const [path, occurrences] of this.inNote(note, active)) {
        if (!here && scope === 'note' && !items.has(path)) continue;
        const item = include(path);
        item.total += occurrences.length;
        item.notes++;
        if (here) item.locations.push({ note, occurrences });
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
          const status = this.statuses.get(item.path) ?? await this.store.originalStatus(item.path, signal);
          if (signal.aborted) return;
          item.status = status;
          this.statuses.set(item.path, status);
        } catch {
          // Unreadable records aren't evidence of a missing Original. Retry on the next scan.
          item.status = 'unknown';
        }
      }));
    }
    return signal.aborted ? [] : rows;
  }
}
