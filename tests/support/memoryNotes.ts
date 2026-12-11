// Notes without Obsidian, for testing Embeds: which files exist, and the embeds and plain links each note holds.
import type { NoteEmbed, NotesPort } from '../../src/embeds';

interface Note {
  embeds: NoteEmbed[];
  links: string[];
}

export class MemoryNotes implements NotesPort {
  private readonly files = new Set<string>();
  private readonly notes = new Map<string, Note>();

  /** Files that exist, such as images. */
  file(...paths: string[]): this {
    for (const path of paths) this.files.add(path);
    return this;
  }

  /** A note with these embeds, in order, and plain links. */
  note(path: string, embeds: string[], links: string[] = []): this {
    this.files.add(path);
    this.notes.set(path, { embeds: embeds.map((link, offset) => ({ link, offset: offset * 10 })), links });
    return this;
  }

  // In the order notes were added, as Obsidian lists them in no particular order.
  linkingTo(path: string): string[] {
    return [...this.notes].filter(([note, { embeds, links }]) =>
      [...embeds.map(({ link }) => link), ...links].some((link) => this.resolve(link, note) === path)).map(([note]) => note);
  }

  // Reversed, to check that Embeds puts them in the note's order itself.
  embedsIn(note: string): NoteEmbed[] {
    return [...(this.notes.get(note)?.embeds ?? [])].reverse();
  }

  // Beside the note first, then from the vault's root, like a relative link in Obsidian.
  resolve(link: string, from: string): string | null {
    const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    if (this.files.has(folder + link)) return folder + link;
    return this.files.has(link) ? link : null;
  }
}
