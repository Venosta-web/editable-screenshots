// Captions are an explicit, one-time note edit. They never enter the Screenshot or the OCR record (ADR 19).
import { stillSelected, type EmbedTarget } from './embeds';
import { afterImageText, blankLine, containerPrefix, countImageText, embedLinksAt, noteSource, type Resolve } from './imageText';
import type { NoteEmbed, NoteInsertion, NotesPort } from './notes';

export class CaptionDestinationChanged extends Error {}
export class CaptionInsertFailed extends Error {}

export interface Caption {
  prefix: string;
  text: string;
  /** Position in a Documentation template that takes the existing or newly saved embed. */
  embed?: NoteEmbed & { customized: boolean };
}

export interface CaptionDestination {
  note: string;
  screenshot?: string;
  recognizedText?: () => Promise<string>;
  prefix(): string | Promise<string>;
}

export interface InsertionActions {
  destination?: CaptionDestination;
  save(caption: Caption): void;
}

/** The preview and the note use exactly the same Markdown, including continuation indentation. */
export function captionMarkdown({ prefix, text }: Caption): string {
  return text.replace(/\r\n?/g, '\n').split('\n')
    .map((line) => line ? prefix + line : blankLine(prefix)).join('\n');
}

export function validCaption(caption: Caption): boolean {
  return !!caption.text.trim() && countImageText(captionMarkdown(caption)) === 0;
}

/** A caption below a table row or two adjacent images has no unambiguous owner. */
function prefixFor(lines: string[], embeds: NoteEmbed[], selected: NoteEmbed): string {
  const { line, ch, original } = selected;
  const source = lines[line]!;
  const surrounding = source.slice(0, ch) + source.slice(ch + original.length);
  const prefix = containerPrefix(source);
  if (prefix === null || /(^|[^\\])\|/.test(surrounding) || embeds.some((e) => e !== selected && e.line === line)) {
    throw new CaptionDestinationChanged();
  }
  return prefix;
}

/** Resolve against live prose each time. The index is usable only across our own link rewrite. */
export function locateCaption(text: string, target: EmbedTarget, path: string, resolve: Resolve) {
  const lines = text.split(/\r?\n/);
  const { embeds } = noteSource(lines);
  const selected = stillSelected(target, embeds);
  if (!selected || resolve(selected.link) !== path) throw new CaptionDestinationChanged();
  return { prefix: prefixFor(lines, embeds, selected), index: embeds.indexOf(selected), selected };
}

/** Check the proposed embed in context before creating any attachment. */
export function draftCaptionPrefix(markdown: string, from: { line: number; ch: number }, to: { line: number; ch: number }): string {
  const lines = markdown.split(/\r?\n/);
  const link = '![[draft.png]]';
  lines.splice(from.line, to.line - from.line + 1, lines[from.line]!.slice(0, from.ch) + link, lines[to.line]!.slice(to.ch));
  const { embeds } = noteSource(lines);
  const selected = embeds.find((e) => e.line === from.line && e.ch === from.ch && e.original === link);
  if (!selected) throw new CaptionDestinationChanged();
  return prefixFor(lines, embeds, selected);
}

/** Keep the author's size or alt text across a local copy. Drafts get Obsidian's final link format. */
function savedEmbed(embed: NonNullable<Caption['embed']>, link: string): string {
  if (!embed.customized) return link;
  const saved = embedLinksAt(link)[0];
  if (saved?.link === embed.link) return embed.original;
  const preview = embedLinksAt(embed.original)[0];
  if (!saved || !preview || saved.wiki !== preview.wiki) return link;
  return embed.original.slice(0, preview.start) + saved.destination + embed.original.slice(preview.start + preview.destination.length);
}

/** First line starts at the old embed's column. Later lines continue the list or quote. */
export function captionBlock(caption: Caption, link: string) {
  if (!validCaption(caption)) throw new CaptionDestinationChanged();
  const { prefix, embed } = caption;
  const lines = captionMarkdown(caption).split('\n');
  if (!embed) return { lines: [link, blankLine(prefix), ...lines, prefix], imageLine: 0 };
  const at = embed.ch + prefix.length;
  const line = lines[embed.line]!;
  lines[embed.line] = line.slice(0, at) + savedEmbed(embed, link) + line.slice(at + embed.original.length);
  lines[0] = lines[0]!.slice(prefix.length);
  lines.push(prefix);
  return { lines, imageLine: embed.line };
}

function insertCaption(text: string, selected: NoteEmbed, caption: Caption): NoteInsertion {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(newline);
  const { line, ch, original } = selected;
  const source = lines[line]!;
  if (containerPrefix(source) !== caption.prefix) throw new CaptionDestinationChanged();
  const at = afterImageText(lines, line);
  const { lines: block, imageLine } = captionBlock(caption, original);
  // Keep surrounding prose on the image line. Only list and quote markers move to the first line.
  const start = source.slice(0, ch);
  const indent = caption.prefix.length;
  if (imageLine === 0) block[0] = start + block[0]!;
  else {
    block[0] = start.slice(0, indent) + block[0]!;
    block[imageLine] = caption.prefix + start.slice(indent) + block[imageLine]!.slice(indent);
  }
  block[imageLine] += source.slice(ch + original.length);
  // Keep the entire generated section directly under its image, outside the author's prose.
  const below = block.splice(imageLine + 1);
  lines.splice(at, 0, ...below);
  lines.splice(line, 1, ...block);
  return { text: lines.join(newline), cursor: { line: at + imageLine + below.length - 1, ch: indent } };
}

/** A local copy can move generated sections. Find the same embed in the rewritten prose. */
export function afterRedirect(text: string, index: number, copy: string, resolve: Resolve, caption: Caption): NoteInsertion {
  const { embeds } = noteSource(text.split(/\r?\n/));
  const selected = embeds[index];
  if (!selected || resolve(selected.link) !== copy) throw new CaptionDestinationChanged();
  return insertCaption(text, selected, caption);
}

/** Preflight before image writes, then validate again inside the editor transaction or vault.process. */
export async function prepareCaption(notes: NotesPort, target: EmbedTarget, path: string, caption: Caption) {
  const resolve: Resolve = (link) => notes.resolve(link, target.note);
  const before = notes.liveText?.(target.note) ?? await notes.read(target.note);
  const { prefix, selected, index } = locateCaption(before, target, path, resolve);
  if (prefix !== caption.prefix || !validCaption(caption)) throw new CaptionDestinationChanged();
  return async (saved: string) => {
    const changed = await notes.process(target.note, (text) => {
      if (saved === path) {
        const current = locateCaption(text, target, path, resolve);
        return insertCaption(text, current.selected, caption);
      }
      // Converting to an animated WebP can make Obsidian rewrite the link during Save.
      const lines = text.split(/\r?\n/);
      const { embeds } = noteSource(lines);
      const renamed = embeds[index];
      if (!renamed || renamed.line !== selected.line || renamed.ch !== selected.ch ||
          resolve(renamed.link) !== saved || prefixFor(lines, embeds, renamed) !== prefix) throw new CaptionDestinationChanged();
      return insertCaption(text, renamed, caption);
    });
    if (!changed) throw new CaptionDestinationChanged();
  };
}
