// Which notes embed a Screenshot, and which Screenshots a note embeds: one answer for the editor, the Add Frame
// picker, renaming a pasted image and the indexer. Embeds reads notes through the notes port
// (notes.ts). Nothing here touches Obsidian.
//
// Use cached embeds across the vault. For the note being edited, source positions must include unsaved typing.
import { noteEmbeds } from './imageText';
import type { NoteEmbed, NotesPort } from './notes';

/** What Embeds reads of notes. */
export type NoteLinks = Pick<NotesPort, 'linkingTo' | 'embedsIn' | 'resolve'>;

export interface EmbeddingNote {
  note: string;
  occurrences: NoteEmbed[];
}

/** Keep the other occurrences too: after a deletion, an identical embed can take the selected one's place. */
export interface EmbedTarget {
  note: string;
  selected: NoteEmbed | null;
  identical: NoteEmbed[];
}

export interface ScreenshotUsage {
  notes: EmbeddingNote[];
  total: number;
  selected: NoteEmbed | null;
  ambiguous: boolean;
}

export type EmbedLocation =
  | { line: number; ch: number }
  | { lineStart: number; lineEnd: number; index: number; count: number };

export function byPosition(a: NoteEmbed, b: Pick<NoteEmbed, 'line' | 'ch'>): number {
  return a.line - b.line || a.ch - b.ch;
}

export function targetOf(note: string, embeds: NoteEmbed[], selected?: NoteEmbed): EmbedTarget {
  return { note, selected: selected ?? null, identical: embeds.filter((embed) => embed.original === selected?.original) };
}

// Unique markup (including width and alt text) may move with the surrounding prose. For identical
// repeats, require the same positions: an ordinal alone could silently select a different embed.
export function stillSelected({ selected, identical }: EmbedTarget, current: NoteEmbed[]): NoteEmbed | null {
  if (!selected) return null;
  const matches = current.filter((embed) => embed.original === selected.original);
  if (matches.length !== identical.length) return null;
  if (matches.length === 1) return matches[0] ?? null;
  if (matches.some((embed, index) => byPosition(embed, identical[index]!) !== 0)) return null;
  return matches.find((embed) => byPosition(embed, selected) === 0) ?? null;
}

export class Embeds {
  constructor(private readonly notes: NoteLinks, private readonly isScreenshot: (path: string) => boolean) {}

  /** The Embedding notes of a Screenshot: Markdown notes that embed it, not merely link to it, by path. */
  notesEmbedding(screenshot: string): string[] {
    return this.usage(screenshot).notes.map(({ note }) => note);
  }

  /** Count embeds, not distinct files or Frames made from a file. Never read every note in the vault. */
  usage(screenshot: string, target?: EmbedTarget, liveText?: string): ScreenshotUsage {
    const paths = new Set(this.notes.linkingTo(screenshot));
    if (target) paths.add(target.note);
    const notes: EmbeddingNote[] = [];
    let total = 0;
    let selected: NoteEmbed | null = null;
    for (const note of paths) {
      if (!note.endsWith('.md')) continue;
      const embeds = target?.note === note && liveText !== undefined ? noteEmbeds(liveText.split('\n')) : this.notes.embedsIn(note);
      const occurrences = this.matching(note, embeds, screenshot);
      if (target?.note === note) selected = stillSelected(target, occurrences);
      if (!occurrences.length) continue;
      notes.push({ note, occurrences });
      total += occurrences.length;
    }
    notes.sort((a, b) => a.note.localeCompare(b.note));
    return { notes, total, selected, ambiguous: !!target && !selected };
  }

  private matching(note: string, embeds: NoteEmbed[], screenshot: string): NoteEmbed[] {
    return embeds.filter(({ link }) => this.screenshotFor(link, note) === screenshot).sort(byPosition);
  }

  /** The Screenshots a note embeds, in the note's order, each once. */
  screenshotsIn(note: string): string[] {
    const embeds = [...this.notes.embedsIn(note)].sort(byPosition);
    const found = new Set<string>();
    for (const { link } of embeds) {
      const path = this.screenshotFor(link, note);
      if (path) found.add(path);
    }
    return [...found];
  }

  /** The Screenshot a link in this note leads to, or null when it leads to no Screenshot. */
  screenshotFor(link: string, from: string): string | null {
    const path = this.notes.resolve(link, from);
    return path && this.isScreenshot(path) ? path : null;
  }

  /** Prefer the embed under the cursor, retaining the command's first-on-line fallback. */
  atCursor(note: string, text: string, cursor: { line: number; ch: number }): { path: string; target: EmbedTarget } | null {
    const embeds = noteEmbeds(text.split('\n'));
    const line = embeds.filter((embed) => embed.line === cursor.line && this.screenshotFor(embed.link, note));
    const selected = line.find(({ ch, original }) => cursor.ch >= ch && cursor.ch < ch + original.length)
      ?? line.find(({ ch, original }) => cursor.ch === ch + original.length) ?? line[0];
    if (!selected) return null;
    const path = this.screenshotFor(selected.link, note);
    if (!path) return null;
    return { path, target: targetOf(note, embeds, selected) };
  }

  /** Live preview gives a source position. Reading view renders only part of the note, so use the section's order. */
  rendered(note: string, text: string, screenshot: string, location: EmbedLocation | null): EmbedTarget {
    const occurrences = this.matching(note, noteEmbeds(text.split('\n')), screenshot);
    let selected: NoteEmbed | undefined;
    if (location && 'lineStart' in location) {
      const section = occurrences.filter(({ line }) => line >= location.lineStart && line <= location.lineEnd);
      if (section.length === location.count) selected = section[location.index];
    } else if (location) {
      selected = occurrences.find((embed) => byPosition(embed, location) === 0)
        ?? occurrences.find(({ line, ch, original }) => line === location.line && ch + original.length === location.ch);
    } else if (occurrences.length === 1) {
      selected = occurrences[0];
    }
    return targetOf(note, occurrences, selected);
  }
}

// Redrawing the embeds of a Screenshot that changed. Obsidian keeps an embedded image on the address it
// rendered it with and does not redraw it when the file is modified, so a saved Screenshot would keep
// showing its old pixels until the note is opened again.

// Obsidian ends the address of a vault file with `?<mtime>`, so the browser fetches it again once it changes.
function withoutQuery(src: string): string {
  const query = src.indexOf('?');
  return query === -1 ? src : src.slice(0, query);
}

/**
 * The address an image should show now: `fresh` when the image shows the same file at an older
 * modification time, otherwise null. `fresh` is the file's current `vault.getResourcePath`.
 */
export function refreshedSource(current: string | null, fresh: string): string | null {
  if (!current || current === fresh) return null;
  return withoutQuery(current) === withoutQuery(fresh) ? fresh : null;
}

/**
 * Points every image in these windows that shows the file behind `fresh` at its current version:
 * embeds in reading view and live preview, page previews and Canvas alike. Returns how many changed.
 */
export function refreshImages(docs: Iterable<Document>, fresh: string): number {
  let refreshed = 0;
  for (const doc of docs) {
    for (const image of Array.from(doc.querySelectorAll('img'))) {
      const src = refreshedSource(image.getAttribute('src'), fresh);
      if (!src) continue;
      image.setAttribute('src', src);
      refreshed++;
    }
  }
  return refreshed;
}
