// Image text sections in a note's Markdown (ADR 0008): finding the embedded Screenshots, reading the sections the
// plugin wrote, and writing them again beneath their embeds. Nothing here touches Obsidian.

import type { NoteEmbed } from './notes';

export const calloutType = 'image-text';

/**
 * The version of the plugin's recognition. Raise it when a change to recognition should replace text read before;
 * sections from an older version are refreshed only when the user runs indexing (ADR 0010). Version 1 is every
 * section written before versions were recorded. Version 3 reads the second language before English (ADR 0015).
 * Version 4 leaves out lines that are noise, such as text read from icons, and symbols before a line (ADR 0016).
 * Version 5 scales Screenshots for Tesseract by the height of their text (ADR 0017). Version 6 turns dark-theme
 * Screenshots into dark text on white for Tesseract (ADR 0018). Version 7 rechecks small labels and ambiguous
 * characters within the same Screenshot or Text recognition area.
 */
export const recognitionVersion = 7;
const title = 'Image text';

export interface ImageText {
  /** The Fingerprint of the Screenshot the text was read from. */
  fingerprint: string;
  /** The Tesseract language codes it was read with, joined by `+`. */
  languages: string;
  /** The recognitionVersion it was read with. */
  recognition: number;
  /**
   * The Text areas it was read from, as `framesTextAreaKey` gives them (ADR 0012): empty when the whole Screenshot
   * was read, which is all a section without them can mean.
   */
  areas: string;
  /** The Recognized text, one entry per line. */
  text: string;
  /** Text was cleared after an image change. The recognition field is the minimum for the next read. */
  pending?: true;
}

/** Resolves an embed's link to the path of the Screenshot it shows, or null for anything else. */
export type Resolve = (link: string) => string | null;

const header = new RegExp(`^([\\s>]*?)> \\[!${calloutType}\\][+-]?`);
// Text areas are only written when there are some. Plugin versions before them don't read such a line as a
// fingerprint, so they read the whole Screenshot again instead of keeping text they can't tell apart (ADR 0012).
// A Screenshot sequence writes each Frame's areas, `/` apart.
const areasOfFrame = String.raw`(?:all|none|[\d,;]+)`;
const fingerprintLine = new RegExp(`^<!-- fingerprint: ([0-9a-f]+) languages: ([a-z_+]*)(?: areas: (${areasOfFrame}(?:/${areasOfFrame})*))? -->$`);
// On a line of its own, so plugin versions before it still read the fingerprint line and leave the section alone.
const recognitionLine = /^<!-- recognition: (\d+) -->$/;
const pendingLine = /^([ \t>]*?)<!-- image-text-pending: (\d+) screenshot: (\S+) -->$/;
// A backtick fence cannot have backticks in its info string. Long inline spans can start a line.
const fence = /^[\s>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
const closingFence = /^[\s>]*(`{3,}|~{3,})[ \t]*$/;

// The prefix that keeps a section inside the same blockquote, callout or list item as its embed line. Null for a
// line a section can't follow, such as a table row.
export function containerPrefix(line: string): string | null {
  // Lists and blockquotes can nest in either order. Continue list markers as whitespace.
  let rest = line, prefix = '';
  for (;;) {
    const part = /^([ \t]*)(>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))/.exec(rest);
    if (!part) break;
    const marker = part[2]!;
    prefix += part[1]! + (marker === '>' ? '>' : ' '.repeat(marker.length));
    rest = rest.slice(part[0].length);
  }
  if (rest.trimStart().startsWith('|')) return null;
  prefix += /^[ \t]*/.exec(rest)?.[0] ?? '';
  return prefix.endsWith('>') ? prefix + ' ' : prefix;
}

export function blankLine(prefix: string): string {
  return prefix.includes('>') ? prefix.replace(/[ \t]*$/, '') : '';
}

// Links of the image embeds on one line, in order: `![[target|size]]` and `![alt](target)`, not in inline code.
export function embedLinks(line: string): string[] {
  return embedLinksAt(line).map(({ link }) => link);
}

interface EmbedLink {
  at: number;
  end: number;
  link: string;
  /** Only the destination is replaced by a local edit. Keep the original encoding and position. */
  destination: string;
  start: number;
  wiki: boolean;
}

function escaped(text: string, at: number): boolean {
  let start = at;
  while (text[start - 1] === '\\') start--;
  return (at - start) % 2 !== 0;
}

/** A code span ends at a run of exactly the opening length. Keep note columns intact. */
function maskInlineCode(line: string): string {
  if (!line.includes('`')) return line;
  const runs = [...line.matchAll(/`+/g)];
  const last = new Map(runs.map((run) => [run[0].length, run.index]));
  let visible = '', start = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    if (last.get(open[0].length) === open.index || escaped(line, open.index)) continue;
    // The last occurrence check above guarantees a matching closer.
    do { i++; } while (runs[i]![0] !== open[0]);
    const end = runs[i]!.index + open[0].length;
    visible += line.slice(start, open.index) + ' '.repeat(end - open.index);
    start = end;
  }
  return visible + line.slice(start);
}

// Match both forms in one pass so a wiki example inside an image title never becomes a second attachment.
// Allow brackets in the label, parentheses in local filenames and closing parentheses inside quoted titles.
const wikiImage = /!\[\[(?<wiki>[^\]\n]+?)\]\]/;
const imageLabel = /!\[(?:\\.|[^[\]\\\n]|\[[^\]\n]*\])*\]/;
const imageTarget = /\(\s*(?<target><[^>\n]+>|(?:\\.|[^\\\s()]|\([^()\n]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/;
const imagePattern = new RegExp(imageLabel.source + imageTarget.source + '|' + wikiImage.source, 'g');

/** The image embeds on one line in order, from the exclamation mark to the end of the embed. */
export function embedLinksAt(line: string): EmbedLink[] {
  const text = maskInlineCode(line);
  const links: EmbedLink[] = [];
  for (const match of text.matchAll(imagePattern)) {
    if (escaped(line, match.index)) continue;
    const { wiki, target } = match.groups!;
    if (wiki) {
      // Inside a table the pipe before a wiki embed's display size is escaped.
      const link = wiki.split('|')[0]?.split('#')[0]?.replace(/\\$/, '').trim();
      if (!link) continue;
      const start = match.index + match[0].indexOf(link, 3);
      links.push({ at: match.index, end: match.index + match[0].length, link, destination: link, start, wiki: true });
      continue;
    }
    const raw = target?.replace(/^<|>$/g, '') ?? '';
    if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    let link = raw;
    try {
      link = decodeURIComponent(raw.replace(/\\([()])/g, '$1'));
    } catch {
      // Not percent-encoded after all: use it as written.
    }
    const start = match.index + match[0].indexOf(raw, match[0].indexOf('](') + 2);
    links.push({ at: match.index, end: match.index + match[0].length, link: link.split('#')[0]!,
      destination: raw.split('#')[0]!, start, wiki: false });
  }
  return links;
}

interface Section {
  /** First line of the section, including the blank line before it when there is one. */
  from: number;
  /** Line after the section, past the blank line that ends it. */
  to: number;
  prefix: string;
  content: ImageText;
  path?: string;
}

function readSection(lines: readonly string[], start: number): Section | null {
  const line = lines[start] ?? '';
  const pending = pendingLine.exec(line);
  if (pending) {
    const prefix = pending[1] ?? '';
    let path: string;
    try {
      path = decodeURIComponent(pending[3] ?? '');
    } catch {
      return null;
    }
    return {
      ...sectionBounds(lines, start, start + 1, prefix),
      prefix,
      path,
      content: { fingerprint: '', languages: '', areas: '', recognition: Number(pending[2]), text: '', pending: true },
    };
  }
  const match = header.exec(line);
  if (!match) return null;
  const prefix = match[1] ?? '';
  const inside = `${prefix}>`;
  let to = start + 1;
  while (to < lines.length && (lines[to] ?? '').startsWith(inside)) to++;
  const body = lines.slice(start + 1, to).map((text) => text.slice(inside.length).replace(/^ /, ''));
  const meta = fingerprintLine.exec(body[0] ?? '');
  const version = meta ? recognitionLine.exec(body[1] ?? '') : null;
  return {
    ...sectionBounds(lines, start, to, prefix),
    prefix,
    content: {
      fingerprint: meta?.[1] ?? '',
      languages: meta?.[2] ?? '',
      areas: meta?.[3] ?? '',
      recognition: version ? Number(version[1]) : 1,
      text: body.slice((meta ? 1 : 0) + (version ? 1 : 0)).map(unescapeLine).join('\n'),
    },
  };
}

function sectionBounds(lines: readonly string[], start: number, end: number, prefix: string): Pick<Section, 'from' | 'to'> {
  const blank = blankLine(prefix);
  return {
    from: start > 0 && lines[start - 1] === blank ? start - 1 : start,
    // The blank line after a section keeps the next line out of it (ADR 0008).
    to: lines[end] === blank ? end + 1 : end,
  };
}

interface ParsedSection {
  after: number;
  section: Section;
  raw: string[];
}

/** Skip complete generated blocks, including the blank lines the indexer owns. */
export function afterImageText(lines: readonly string[], embedLine: number): number {
  let at = embedLine + 1;
  while (at < lines.length) {
    const section = readSection(lines, at) ?? readSection(lines, at + 1);
    if (!section || section.from !== at) break;
    at = section.to;
  }
  return at;
}

interface Parsed {
  /** The note's lines without any Image text section. */
  lines: string[];
  /** For each line of `lines` that ends a section-less run before a removed section: the section that followed. */
  sections: ParsedSection[];
}

// Takes every Image text section out of the note. Sections inside fenced code are text, not sections.
function parse(markdown: string): Parsed {
  const source = markdown.split(/\r?\n/);
  const lines: string[] = [];
  const sections: Parsed['sections'] = [];
  let fenced: string | null = null;
  for (let index = 0; index < source.length; index++) {
    const line = source[index] ?? '';
    const marker: string | undefined = (fenced ? closingFence : fence).exec(line)?.[1];
    if (fenced) {
      if (marker && marker[0] === fenced[0] && marker.length >= fenced.length) fenced = null;
      lines.push(line);
      continue;
    }
    if (marker) {
      fenced = marker;
      lines.push(line);
      continue;
    }
    const section = readSection(source, index);
    if (!section) {
      lines.push(line);
      continue;
    }
    // The blank line before the section was written with it.
    if (section.from < index) lines.pop();
    sections.push({ after: lines.length - 1, section, raw: source.slice(section.from, section.to) });
    index = section.to - 1;
  }
  return { lines, sections };
}

interface Embed {
  line: number;
  path: string;
}

/** Source positions for live editor text, before Obsidian updates its metadata. */
export function noteEmbeds(lines: readonly string[]): NoteEmbed[] {
  return scanNote(lines);
}

/** Leave source positions intact while excluding code, comments and generated Image text from guide instructions. */
export function noteSource(lines: readonly string[]): { embeds: NoteEmbed[]; prose: string[] } {
  const prose: string[] = new Array<string>(lines.length).fill('');
  return { embeds: scanNote(lines, { prose }), prose };
}

/** Keep positions, never the recognized text itself, for inspection of omitted sections. */
export interface ExportSection {
  line: number;
  pendingPath?: string;
}

/** Find the edits needed for a standalone Markdown reader, including lines owned by the indexer. */
export function exportSource(lines: readonly string[]) {
  const generated = { lines: new Set<number>(), sections: [] as ExportSection[] };
  return { embeds: scanNote(lines, { generated }), generated: generated.lines, sections: generated.sections };
}

interface ScanOptions {
  prose?: string[];
  generated?: { lines: Set<number>; sections: ExportSection[] };
}

function scanNote(lines: readonly string[], { prose, generated }: ScanOptions = {}): NoteEmbed[] {
  const found: NoteEmbed[] = [];
  const frontmatterEnd = lines[0]?.trim() === '---' ? lines.findIndex((line, i) => i > 0 && line.trim() === '---') : -1;
  let fenced: string | null = null;
  let commentEnd: string | null = null;
  let sectionEnd = 0;
  let listIndent = 0, indented = false, blank = true;
  lines.forEach((text, line) => {
    if (line <= frontmatterEnd || line < sectionEnd) return;
    if (fenced) {
      const marker = closingFence.exec(text)?.[1];
      if (marker && marker[0] === fenced[0] && marker.length >= fenced.length) {
        fenced = null;
        blank = true;
      }
      return;
    }
    if (generated && !commentEnd) {
      // Standalone Markdown treats four spaces after a blank line as code. Obsidian allows tab-indented
      // embeds, so only apply this rule to the export. Count from the content column inside a list.
      const content = text.replace(/^(?: {0,3}> ?)+/, '').replace(/^\t/, '    ');
      if (content.trim()) {
        const indent = content.length - content.trimStart().length;
        if (indent < listIndent) listIndent = 0;
        indented = (indented || blank) && indent >= listIndent + 4;
        blank = false;
        const list = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+/.exec(content);
        if (list && !indented) listIndent = list[0].length;
      } else blank = true;
      const section = readSection(lines, line);
      if (section && (!indented || section.content.pending || section.content.fingerprint)) {
        sectionEnd = section.to;
        generated.sections.push({ line, pendingPath: section.path });
        for (let i = section.from; i < sectionEnd; i++) generated.lines.add(i);
        blank = true;
        return;
      }
      if (indented) return;
    }
    const marker = !commentEnd && fence.exec(text)?.[1];
    if (marker) {
      fenced = marker;
      return;
    }
    if (prose && !commentEnd && header.test(text)) {
      sectionEnd = readSection(lines, line)!.to;
      return;
    }
    // Commented-out examples are prose. Keep source columns intact for an edit on the same line.
    let visible = text;
    if (commentEnd || text.includes('%%') || text.includes('<!--')) {
      let start = 0;
      for (const token of maskInlineCode(text).matchAll(/<!--|-->|%%/g)) {
        if (commentEnd) {
          if (token[0] !== commentEnd) continue;
          const end = token.index + token[0].length;
          visible = visible.slice(0, start) + ' '.repeat(end - start) + text.slice(end);
          commentEnd = null;
        } else if ((token[0] === '<!--' || token[0] === '%%') && !escaped(text, token.index)) {
          start = token.index;
          commentEnd = token[0] === '%%' ? '%%' : '-->';
        }
      }
      if (commentEnd) visible = visible.slice(0, start);
    }
    if (prose) prose[line] = visible;
    for (const { link, at, end } of embedLinksAt(visible)) {
      found.push({ line, ch: at, original: text.slice(at, end), link });
    }
  });
  return found;
}

// Usage includes table cells. Only the Image text writer needs a place for a section below the line.
function embeds(lines: string[], resolve: Resolve): Embed[] {
  const seen = new Set<string>();
  const found: Embed[] = [];
  for (const { line, link } of noteEmbeds(lines)) {
    if (containerPrefix(lines[line] ?? '') === null) continue;
    const path = resolve(link);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    found.push({ line, path });
  }
  return found;
}

/** The Screenshots a note embeds, in order, each once. */
export function embeddedScreenshots(markdown: string, resolve: Resolve): string[] {
  return embeds(parse(markdown).lines, resolve).map(({ path }) => path);
}

/** The Image text sections a note holds, by the Screenshot whose embed they sit beneath. */
export function imageTextSections(markdown: string, resolve: Resolve, movedPath?: Resolve): Map<string, ImageText> {
  const { lines, sections } = parse(markdown);
  return new Map([...sectionsByScreenshot(sections, embeds(lines, resolve), movedPath)]
    .map(([path, { section }]) => [path, section.content]));
}

function sectionsByScreenshot(sections: ParsedSection[], screenshots: Embed[], movedPath?: Resolve): Map<string, ParsedSection> {
  type LineSections = { pending: Map<string, ParsedSection>; saved: ParsedSection[] };
  const found = new Map<string, ParsedSection>();
  const byLine = new Map<number, LineSections>();
  for (const entry of sections) {
    const records: LineSections = byLine.get(entry.after) ?? { pending: new Map(), saved: [] };
    if (entry.section.path) records.pending.set(movedPath?.(entry.section.path) ?? entry.section.path, entry);
    else records.saved.push(entry);
    byLine.set(entry.after, records);
  }
  for (const { line, path } of screenshots) {
    const records = byLine.get(line);
    if (!records) continue;
    // Pending recognition names its Screenshot. Older sections occupy the remaining embeds in order.
    const entry = records.pending.get(path) ?? records.saved.shift();
    if (entry) found.set(path, entry);
  }
  return found;
}

/**
 * A local edit has changed only link destinations, without adding or removing lines. Match the old
 * sections BEFORE changing links, or the copy could inherit searchable text the author just redacted.
 * Move only the shared section and leave unrelated blocks (including unknown metadata) verbatim.
 */
export function splitImageText(before: string, after: string, resolve: Resolve, shared: string, copy: string): string {
  const newline = before.includes('\r\n') ? '\r\n' : '\n';
  const original = parse(before.replaceAll('\r\n', '\n'));
  if (!original.sections.length) return after;
  const sections = sectionsByScreenshot(original.sections, embeds(original.lines, resolve));
  const prior = sections.get(shared);
  if (!prior || (!prior.section.content.fingerprint && !prior.section.content.pending)) return after;

  const { lines } = parse(after.replaceAll('\r\n', '\n'));
  const blocks = new Map<number, string[][]>();
  const append = (line: number, block: string[]) => blocks.set(line, [...(blocks.get(line) ?? []), block]);
  // Saved sections without a path are paired in embed order, even when several share this line.
  for (const { line, path } of embeds(lines, resolve)) {
    const entry = sections.get(path);
    if (path === copy) {
      // Pending sections identify their image by path. Retain the minimum recognition version (ADR 0021).
      const prefix = containerPrefix(lines[line]!)!;
      append(line, sectionLines(prefix, { ...prior.section.content, pending: true }, copy));
    } else if (path === shared) {
      const prefix = containerPrefix(lines[line]!)!;
      append(line, prefix === prior.section.prefix ? prior.raw : sectionLines(prefix, prior.section.content, shared));
    } else if (entry) {
      append(line, entry.raw);
    }
  }
  // Preserve even unpaired sections in archived or partially indexed notes.
  const paired = new Set(sections.values());
  for (const entry of original.sections) if (!paired.has(entry)) append(entry.after, entry.raw);
  return joinSections(lines, blocks, newline);
}

/**
 * Replace only the generated section of this Screenshot, in place. Cleanup also applies to archived notes
 * where rebuilding every section or normalizing the author's surrounding Markdown would be inappropriate.
 */
export function replaceImageTextSection(
  markdown: string, resolve: Resolve, path: string, replace: (section: ImageText) => ImageText | null, movedPath?: Resolve,
): string {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const source = markdown.split(newline);
  const { lines, sections } = parse(source.join('\n'));
  const section = sectionsByScreenshot(sections, embeds(lines, resolve), movedPath).get(path)?.section;
  if (!section || (!section.content.fingerprint && !section.content.pending)) return markdown;
  const next = replace(section.content);
  if (next === section.content) return markdown;
  source.splice(section.from, section.to - section.from, ...(next ? sectionLines(section.prefix, next, path) : []));
  return source.join(newline);
}

/**
 * The note with exactly one Image text section beneath the first embed of each Screenshot that `sectionFor`
 * returns text for, and no other. Unchanged input comes back unchanged, character for character.
 */
export function withImageText(
  markdown: string, resolve: Resolve, sectionFor: (path: string) => ImageText | null, movedPath?: Resolve,
): string {
  const { lines, sections } = parse(markdown);
  const screenshots = embeds(lines, resolve);
  const existing = sectionsByScreenshot(sections, screenshots, movedPath);
  const byLine = new Map<number, string[][]>();
  for (const { line, path } of screenshots) {
    const content = sectionFor(path);
    const prefix = containerPrefix(lines[line] ?? '');
    if (!content || prefix === null) continue;
    const prior = existing.get(path);
    const block = prior && preservesNewerSection(prior.section, prefix, content)
      ? prior.raw
      : sectionLines(prefix, content, path);
    byLine.set(line, [...(byLine.get(line) ?? []), block]);
  }
  return joinSections(lines, byLine, markdown.includes('\r\n') ? '\r\n' : '\n');
}

function joinSections(lines: string[], byLine: Map<number, string[][]>, newline: string): string {
  const out = (byLine.get(-1) ?? []).flat();
  lines.forEach((line, index) => {
    out.push(line);
    for (const block of byLine.get(index) ?? []) out.push(...block);
  });
  return out.join(newline);
}

function preservesNewerSection(prior: Section, prefix: string, content: ImageText): boolean {
  const saved = prior.content;
  return !content.pending && content.recognition > recognitionVersion && content.recognition === saved.recognition
    && prior.prefix === prefix && content.fingerprint === saved.fingerprint && content.areas === saved.areas
    && content.languages === saved.languages && content.text === saved.text;
}

/** The note without any Image text section. */
export function withoutImageText(markdown: string): string {
  const { lines, sections } = parse(markdown);
  return sections.length ? lines.join(markdown.includes('\r\n') ? '\r\n' : '\n') : markdown;
}

/** How many Image text sections a note holds. */
export function countImageText(markdown: string): number {
  return parse(markdown).sections.length;
}

function sectionLines(prefix: string, content: ImageText, path: string): string[] {
  if (content.pending) {
    const blank = blankLine(prefix);
    return [blank, `${prefix}<!-- image-text-pending: ${content.recognition} screenshot: ${encodeURIComponent(path)} -->`, blank];
  }
  const inside = `${prefix}>`;
  const body = content.text.split('\n').map((line) => line.replace(/\s+$/, ''));
  while (body.length && !body[body.length - 1]) body.pop();
  while (body.length && !body[0]) body.shift();
  return [
    blankLine(prefix),
    `${inside} [!${calloutType}]- ${title}`,
    `${inside} <!-- fingerprint: ${content.fingerprint} languages: ${content.languages}${content.areas ? ` areas: ${content.areas}` : ''} -->`,
    `${inside} <!-- recognition: ${content.recognition} -->`,
    ...body.map((line) => (line ? `${inside} ${escapeLine(line)}` : inside)),
    // Without it, a line right below would continue the callout and disappear into it when it is collapsed.
    blankLine(prefix),
  ];
}

/** Recognized text as an OCR engine returns it, tidied for a section: no trailing spaces, no empty lines at the ends. */
export function tidyText(text: string): string {
  return text.split('\n').map((line) => line.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, '');
}

/** The Recognized text of a Screenshot sequence: each Frame's, in Frame order, a blank line apart. Frames without text add nothing. */
export function joinFrameTexts(texts: string[]): string {
  return texts.map(tidyText).filter(Boolean).join('\n\n');
}

// Recognized text must stay text: a line must not start a heading, list or quote, nothing may open a link, embed,
// tag, comment, math or HTML, and the section's own comment must not be closed early.
export function escapeLine(line: string): string {
  return line
    .replace(/\\/g, '\\\\')
    .replace(/(\[\[|!\[|\]\(|%%|\$|==|<(?=[a-z!/?])|-->)/gi, (token) => `\\${token}`)
    .replace(/#(?=[^\s#])/g, '\\#')
    .replace(/^(\s*)([#>*+-]|\d+[.)]|`{3,}|~{3,}|\||=+$|-+$)/, '$1\\$2');
}

function unescapeLine(line: string): string {
  return line.replace(/\\(.)/g, '$1');
}
