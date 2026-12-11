// Which notes embed a Screenshot, and which Screenshots a note embeds: one answer for the editor, the Add Frame
// picker, renaming a pasted image and the indexer. Embeds reads notes through a port: ObsidianNotes
// (obsidianNotes.ts) over Obsidian's metadata cache, and one in memory for the tests. Nothing here touches Obsidian.
//
// The answer comes from the metadata cache. Writing Image text parses the note itself (imageText.ts), because it needs
// lines and quote prefixes; where the two differ, such as an embed in a table row, the indexer looks at the note and
// the writer puts nothing there, as before.
import { embedLinksAt } from './imageText';

/** An embed as a note's metadata lists it: the link as written, and where it starts in the note. */
export interface NoteEmbed {
  link: string;
  offset: number;
}

export interface NotesPort {
  /** The files whose links, embeds or not, resolve to this path, in no particular order. */
  linkingTo(path: string): string[];
  /** A note's embeds; none for a file whose metadata isn't read yet. */
  embedsIn(note: string): NoteEmbed[];
  /** The path of the existing file a link in this note leads to, or null. */
  resolve(link: string, from: string): string | null;
}

export class Embeds {
  constructor(private readonly notes: NotesPort, private readonly isScreenshot: (path: string) => boolean) {}

  /** The Embedding notes of a Screenshot: Markdown notes that embed it, not merely link to it, by path. */
  notesEmbedding(screenshot: string): string[] {
    return this.notes.linkingTo(screenshot)
      .filter((note) => note.endsWith('.md') && this.screenshotsIn(note).includes(screenshot))
      .sort((a, b) => a.localeCompare(b));
  }

  /** The Screenshots a note embeds, in the note's order, each once. */
  screenshotsIn(note: string): string[] {
    const embeds = [...this.notes.embedsIn(note)].sort((a, b) => a.offset - b.offset);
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

  /**
   * The Screenshot embedded under the cursor on a line of a note, else the first one embedded on that line. Reads the
   * line as it is now, which the metadata cache catches up with only after a pause in typing.
   */
  screenshotAt(note: string, line: string, ch: number): string | null {
    const shots = embedLinksAt(line).flatMap(({ at, end, link }) => {
      const path = this.screenshotFor(link, note);
      return path ? [{ at, end, path }] : [];
    });
    return (shots.find(({ at, end }) => ch >= at && ch <= end) ?? shots[0])?.path ?? null;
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
