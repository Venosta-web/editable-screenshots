// Notes without Obsidian: each note is its text, and its embeds and links are read from that text the way Obsidian's
// metadata cache would list them. Other files exist when added here, or when `files` says so.
import { embedLinksAt } from '../../src/imageText';
import type { NoteEmbed, NotesPort } from '../../src/notes';

export class MemoryNotes implements NotesPort {
  private readonly own = new Set<string>();
  private readonly notes = new Map<string, string>();
  /** Every note read, in order. */
  readonly reads: string[] = [];

  /** `files` adds the files a store's storage holds, such as Screenshots. */
  constructor(private readonly files: { has(path: string): boolean } = new Set<string>()) {}

  /** Files that exist, such as images. */
  file(...paths: string[]): this {
    for (const path of paths) this.own.add(path);
    return this;
  }

  /** A note with this text, put in place or replaced. */
  note(path: string, text: string): this {
    this.notes.set(path, text);
    return this;
  }

  text(path: string): string {
    return this.notes.get(path) ?? '';
  }

  exists(path: string): boolean {
    return this.notes.has(path) || this.own.has(path) || this.files.has(path);
  }

  // In the order notes were added: Obsidian lists them in no particular order.
  linkingTo(path: string): string[] {
    return [...this.notes.keys()].filter((note) =>
      [...this.embedsIn(note).map(({ link }) => link), ...plainLinks(this.text(note))]
        .some((link) => this.resolve(link, note) === path));
  }

  // Reversed, to check that Embeds puts them in the note's order itself.
  embedsIn(note: string): NoteEmbed[] {
    const embeds: NoteEmbed[] = [];
    let offset = 0;
    for (const line of this.text(note).split('\n')) {
      for (const { at, link } of embedLinksAt(line)) embeds.push({ link, offset: offset + at });
      offset += line.length + 1;
    }
    return embeds.reverse();
  }

  // Beside the note first, then from the vault's root, like a relative link in Obsidian.
  resolve(link: string, from: string): string | null {
    const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    if (this.exists(folder + link)) return folder + link;
    return this.exists(link) ? link : null;
  }

  markdownNotes(): string[] {
    return [...this.notes.keys()].filter((path) => path.endsWith('.md'));
  }

  async read(note: string): Promise<string> {
    this.reads.push(note);
    if (!this.notes.has(note)) throw new Error(`No note at ${note}`);
    return this.text(note);
  }

  async process(note: string, change: (text: string) => string): Promise<boolean> {
    const current = this.text(note);
    const updated = change(current);
    this.notes.set(note, updated);
    return updated !== current;
  }
}

// `[[target]]` links that are not embeds.
function plainLinks(text: string): string[] {
  return [...text.matchAll(/(?<!!)\[\[([^\]|#\n]+)/g)].map((match) => match[1]!.trim());
}
