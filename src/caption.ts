// Captions are an explicit, one-time note edit. They never enter the Screenshot or the OCR record (ADR 19).
import { stillSelected, type EmbedTarget } from './embeds';
import { afterImageText, blankLine, containerPrefix, imageTextMarker, noteSource, type Resolve } from './imageText';
import type { NoteEmbed, NoteInsertion, NotesPort } from './notes';

export class CaptionDestinationChanged extends Error {}
export class CaptionInsertFailed extends Error {}

export interface Caption {
  prefix: string;
  text: string;
}

/** The preview and the note use exactly the same Markdown, including continuation indentation. */
export function captionMarkdown({ prefix, text }: Caption): string {
  return text.replace(/\r\n?/g, '\n').trim().split('\n')
    .map((line) => line.trim() ? prefix + line : blankLine(prefix)).join('\n');
}

export function validCaption(caption: Caption): boolean {
  return !!caption.text.trim() && !captionMarkdown(caption).split('\n').some(imageTextMarker);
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

/** Include a blank continuation line for the next instruction or paste. */
export function captionLines(caption: Caption): string[] {
  if (!validCaption(caption)) throw new CaptionDestinationChanged();
  return [blankLine(caption.prefix), ...captionMarkdown(caption).split('\n'), caption.prefix];
}

function insertCaption(text: string, line: number, caption: Caption): NoteInsertion {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(newline);
  if (containerPrefix(lines[line]!) !== caption.prefix) throw new CaptionDestinationChanged();
  const at = afterImageText(lines, line);
  const block = captionLines(caption);
  lines.splice(at, 0, ...block);
  return { text: lines.join(newline), cursor: { line: at + block.length - 1, ch: caption.prefix.length } };
}

/** A local copy can move generated sections. Find the same embed in the rewritten prose. */
export function afterRedirect(text: string, index: number, copy: string, resolve: Resolve, caption: Caption): NoteInsertion {
  const { embeds } = noteSource(text.split(/\r?\n/));
  const selected = embeds[index];
  if (!selected || resolve(selected.link) !== copy) throw new CaptionDestinationChanged();
  return insertCaption(text, selected.line, caption);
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
        return insertCaption(text, current.selected.line, caption);
      }
      // Converting to an animated WebP can make Obsidian rewrite the link during Save.
      const lines = text.split(/\r?\n/);
      const { embeds } = noteSource(lines);
      const renamed = embeds[index];
      if (!renamed || renamed.line !== selected.line || renamed.ch !== selected.ch ||
          resolve(renamed.link) !== saved || prefixFor(lines, embeds, renamed) !== prefix) throw new CaptionDestinationChanged();
      return insertCaption(text, renamed.line, caption);
    });
    if (!changed) throw new CaptionDestinationChanged();
  };
}
