// The notes port: what the plugin needs to know about notes, and the one way it changes them. ObsidianNotes
// (obsidianNotes.ts) is the port over Obsidian's vault, metadata cache and open editors; the tests have one in memory.

/** An embed as a note's metadata lists it: the link as written, and where it starts in the note. */
export interface NoteEmbed {
  link: string;
  original: string;
  /** Zero-based source position of the exclamation mark. */
  line: number;
  ch: number;
}

export interface NotesPort {
  /** The files whose links, embeds or not, resolve to this path, in no particular order. */
  linkingTo(path: string): string[];
  /** A note's embeds; none for a file whose metadata isn't read yet. */
  embedsIn(note: string): NoteEmbed[];
  /** The path of the existing file a link in this note leads to, or null. */
  resolve(link: string, from: string): string | null;
  /** Whether a file or folder is at this path. */
  exists(path: string): boolean;
  /** Every Markdown note in the vault. */
  markdownNotes(): string[];
  /** A note's text, as last saved or cached. */
  read(note: string): Promise<string>;
  /**
   * Changes a note's text and says whether anything changed. A note open for editing changes through its editor, so
   * its cursor and unsaved typing stay; any other note changes atomically.
   */
  process(note: string, change: (text: string) => string): Promise<boolean>;
}
