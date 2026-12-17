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

/** Cursor coordinates refer to the updated note, after the entire change. */
export interface NoteInsertion {
  text: string;
  cursor: { line: number; ch: number };
}

export type NoteChange = (text: string) => string | NoteInsertion;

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
  /** Unsaved editor text, when available. */
  liveText?(note: string): string | undefined;
  /**
   * Apply changes to live editor text or atomically to the file. Preserve the cursor unless an
   * explicit insertion supplies a new position.
   */
  process(note: string, change: NoteChange): Promise<boolean>;
}
