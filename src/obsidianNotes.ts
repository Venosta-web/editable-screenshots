// The notes port of Embeds over Obsidian's metadata cache.
import { getLinkpath, type MetadataCache } from 'obsidian';
import type { NoteEmbed, NotesPort } from './embeds';

/** Notes as Obsidian's metadata cache knows them. */
export class ObsidianNotes implements NotesPort {
  constructor(private readonly cache: MetadataCache) {}

  linkingTo(path: string): string[] {
    return Object.entries(this.cache.resolvedLinks).filter(([, targets]) => targets[path]).map(([note]) => note);
  }

  embedsIn(note: string): NoteEmbed[] {
    return (this.cache.getCache(note)?.embeds ?? []).map(({ link, position }) => ({ link, offset: position.start.offset }));
  }

  resolve(link: string, from: string): string | null {
    return this.cache.getFirstLinkpathDest(getLinkpath(link), from)?.path ?? null;
  }
}
