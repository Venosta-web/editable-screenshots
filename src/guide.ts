import { stillSelected, type Embeds, type EmbedTarget } from './embeds';
import { headingLines } from './files';
import { noteSource } from './imageText';
import type { NoteEmbed } from './notes';
import type { ScreenshotStore } from './store/store';

export interface StepSuggestion {
  previous: string | null;
  number: number;
}

/** Resolve the current occurrence again when asked. A draft has only its insertion point. */
export async function stepSuggestion(links: Embeds, store: Pick<ScreenshotStore, 'nextStepNumber'>, text: string,
  at: { target: EmbedTarget; path: string } | { note: string; line: number; ch: number }): Promise<StepSuggestion | null> {
  const { embeds, prose } = noteSource(text.split(/\r?\n/));
  const note = 'target' in at ? at.target.note : at.note;
  const position = 'target' in at ? stillSelected(at.target, embeds) : at;
  if (!position || ('path' in at && 'link' in position && links.screenshotFor(position.link, note) !== at.path)) return null;
  // Compare heading positions, since consecutive sections can have identical titles.
  let start = 0;
  for (const line of headingLines(prose).keys()) {
    if (line > position.line) break;
    start = line;
  }
  for (let i = embeds.length - 1; i >= 0; i--) {
    const embed = embeds[i]!;
    if (embed.line < start) break;
    if (embed.line > position.line || (embed.line === position.line && embed.ch >= position.ch)) continue;
    const previous = links.screenshotFor(embed.link, note);
    if (!previous) continue;
    const number = await store.nextStepNumber(previous);
    return number === null ? null : { previous, number };
  }
  return { previous: null, number: 1 };
}

/** One occurrence, including the source position needed to edit just this embed. No decoded images. */
export interface GuideItem {
  path: string;
  target: EmbedTarget & { selected: NoteEmbed };
  heading: string;
  instructions: string;
  number: number;
  total: number;
}

export type GuideMove = -1 | 0 | 1;
export interface GuideEdit {
  item: GuideItem;
  replace: boolean;
  done(move: GuideMove): void;
}

/** Use the live note, including unsaved edits. A local save can change paths and source columns. */
export function guideItems(links: Embeds, note: string, text: string): GuideItem[] {
  const { embeds, prose } = noteSource(text.split(/\r?\n/));
  const headings = headingLines(prose);
  const imageLines = new Set<number>();
  const identical = new Map<string, NoteEmbed[]>();
  for (const embed of embeds) {
    imageLines.add(embed.line);
    const group = identical.get(embed.original) ?? [];
    group.push(embed);
    identical.set(embed.original, group);
  }
  // Strip markup right to left to preserve the positions of earlier embeds on the same line.
  for (let i = embeds.length - 1; i >= 0; i--) {
    const { line, ch, original } = embeds[i]!;
    const source = prose[line]!;
    prose[line] = source.slice(0, ch) + ' ' + source.slice(ch + original.length);
  }
  function nearby(line: number, step: -1 | 1): string[] {
    const lines: string[] = [];
    for (let i = line + step; i >= 0 && i < prose.length && lines.length < 2; i += step) {
      if (headings.has(i) || imageLines.has(i)) break;
      const instruction = prose[i]!.trim();
      if (instruction) lines.push(instruction);
    }
    return lines;
  }
  const items: GuideItem[] = [];
  let heading = '';
  let line = 0;
  for (const embed of embeds) {
    const path = links.screenshotFor(embed.link, note);
    if (!path) continue;
    while (line <= embed.line) heading = headings.get(line++) ?? heading;
    const instructions = [
      ...nearby(embed.line, -1).reverse(), prose[embed.line]!.trim().replace(/ +/g, ' '), ...nearby(embed.line, 1),
    ].filter(Boolean).join('\n');
    const target = { note, selected: embed, identical: identical.get(embed.original)! };
    items.push({ path, target, heading, instructions, number: items.length + 1, total: 0 });
  }
  for (const item of items) item.total = items.length;
  return items;
}
