// Image text sections in a note's Markdown (ADR 0008): finding the embedded Screenshots, reading the sections the
// plugin wrote, and writing them again beneath their embeds. Nothing here touches Obsidian.

export const calloutType = 'image-text';

/**
 * The version of the plugin's recognition. Raise it when a change to recognition should replace text read before;
 * sections from an older version are refreshed only when the user runs indexing (ADR 0010). Version 1 is every
 * section written before versions were recorded.
 */
export const recognitionVersion = 2;
const title = 'Image text';

export interface ImageText {
  /** The Fingerprint of the Screenshot the text was read from. */
  fingerprint: string;
  /** The Tesseract language codes it was read with, joined by `+`. */
  languages: string;
  /** The recognitionVersion it was read with. */
  recognition: number;
  /**
   * The Text areas it was read from, as `textAreaKey` gives them (ADR 0012): empty when the whole Screenshot was read,
   * which is all a section without them can mean.
   */
  areas: string;
  /** The Recognized text, one entry per line. */
  text: string;
}

/** Resolves an embed's link to the path of the Screenshot it shows, or null for anything else. */
export type Resolve = (link: string) => string | null;

const header = new RegExp(`^([\\s>]*?)> \\[!${calloutType}\\][+-]?`);
// Text areas are only written when there are some. Plugin versions before them don't read such a line as a
// fingerprint, so they read the whole Screenshot again instead of keeping text they can't tell apart (ADR 0012).
const fingerprintLine = /^<!-- fingerprint: ([0-9a-f]+) languages: ([a-z_+]*)(?: areas: (none|[\d,;]+))? -->$/;
// On a line of its own, so plugin versions before it still read the fingerprint line and leave the section alone.
const recognitionLine = /^<!-- recognition: (\d+) -->$/;
const fence = /^[\s>]*(`{3,}|~{3,})/;

// The prefix that keeps a section inside the same blockquote, callout or list item as its embed line. Null for a
// line a section can't follow, such as a table row.
function containerPrefix(line: string): string | null {
  const quote = /^(?:[ \t]*>[ \t]?)*/.exec(line)?.[0] ?? '';
  const rest = line.slice(quote.length);
  if (rest.trimStart().startsWith('|')) return null;
  const item = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)/.exec(rest);
  const indent = item ? ' '.repeat(item[0].length) : (/^[ \t]*/.exec(rest)?.[0] ?? '');
  return quote.replace(/[ \t]*$/, quote ? ' ' : '') + indent;
}

function blankLine(prefix: string): string {
  return prefix.includes('>') ? prefix.replace(/[ \t]*$/, '') : '';
}

// Links of the image embeds on one line, in order: `![[target|size]]` and `![alt](target)`, not in inline code.
export function embedLinks(line: string): string[] {
  const text = line.replace(/(`+)[^`]*?\1/g, (code) => ' '.repeat(code.length));
  const links: { at: number; link: string }[] = [];
  for (const match of text.matchAll(/!\[\[([^\]\n]+?)\]\]/g)) {
    const link = match[1]?.split('|')[0]?.split('#')[0]?.trim();
    if (link) links.push({ at: match.index, link });
  }
  for (const match of text.matchAll(/!\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^)\s]+)[^)\n]*\)/g)) {
    const raw = match[1]?.replace(/^<|>$/g, '') ?? '';
    if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    let link = raw;
    try {
      link = decodeURIComponent(raw);
    } catch {
      // Not percent-encoded after all: use it as written.
    }
    links.push({ at: match.index, link: link.split('#')[0] ?? link });
  }
  return links.sort((a, b) => a.at - b.at).map(({ link }) => link);
}

interface Section {
  /** First line of the section, including the blank line before it when there is one. */
  from: number;
  /** Line after the section, past the blank line that ends it. */
  to: number;
  prefix: string;
  content: ImageText;
}

function readSection(lines: string[], start: number): Section | null {
  const line = lines[start] ?? '';
  const match = header.exec(line);
  if (!match) return null;
  const prefix = match[1] ?? '';
  const inside = `${prefix}>`;
  let to = start + 1;
  while (to < lines.length && (lines[to] ?? '').startsWith(inside)) to++;
  const body = lines.slice(start + 1, to).map((text) => text.slice(inside.length).replace(/^ /, ''));
  const meta = fingerprintLine.exec(body[0] ?? '');
  const version = meta ? recognitionLine.exec(body[1] ?? '') : null;
  const from = start > 0 && lines[start - 1] === blankLine(prefix) ? start - 1 : start;
  // The blank line after a section keeps the next line out of it (ADR 0008).
  const end = to < lines.length && lines[to] === blankLine(prefix) ? to + 1 : to;
  return {
    from,
    to: end,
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

interface Parsed {
  /** The note's lines without any Image text section. */
  lines: string[];
  /** For each line of `lines` that ends a section-less run before a removed section: the section that followed. */
  sections: { after: number; content: ImageText }[];
}

// Takes every Image text section out of the note. Sections inside fenced code are text, not sections.
function parse(markdown: string): Parsed {
  const source = markdown.split('\n');
  const lines: string[] = [];
  const sections: Parsed['sections'] = [];
  let fenced: string | null = null;
  for (let index = 0; index < source.length; index++) {
    const line = source[index] ?? '';
    const marker = fence.exec(line)?.[1];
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
    sections.push({ after: lines.length - 1, content: section.content });
    index = section.to - 1;
  }
  return { lines, sections };
}

interface Embed {
  line: number;
  path: string;
}

// The Screenshots a note embeds, each with the first line that embeds it.
function embeds(lines: string[], resolve: Resolve): Embed[] {
  const seen = new Set<string>();
  const found: Embed[] = [];
  let fenced: string | null = null;
  lines.forEach((line, index) => {
    const marker = fence.exec(line)?.[1];
    if (fenced) {
      if (marker && marker[0] === fenced[0] && marker.length >= fenced.length) fenced = null;
      return;
    }
    if (marker) {
      fenced = marker;
      return;
    }
    if (containerPrefix(line) === null) return;
    for (const link of embedLinks(line)) {
      const path = resolve(link);
      if (!path || seen.has(path)) continue;
      seen.add(path);
      found.push({ line: index, path });
    }
  });
  return found;
}

/** The Screenshots a note embeds, in order, each once. */
export function embeddedScreenshots(markdown: string, resolve: Resolve): string[] {
  return embeds(parse(markdown).lines, resolve).map(({ path }) => path);
}

/** The Image text sections a note holds, by the Screenshot whose embed they sit beneath. */
export function imageTextSections(markdown: string, resolve: Resolve): Map<string, ImageText> {
  const { lines, sections } = parse(markdown);
  const found = new Map<string, ImageText>();
  const byLine = new Map<number, ImageText[]>();
  for (const { after, content } of sections) byLine.set(after, [...(byLine.get(after) ?? []), content]);
  for (const [line, contents] of byLine) {
    const paths = embeds([lines[line] ?? ''], resolve).map(({ path }) => path);
    // Several sections after one line belong to its embeds in order.
    contents.forEach((content, index) => {
      const path = paths[index];
      if (path && !found.has(path)) found.set(path, content);
    });
  }
  return found;
}

/**
 * The note with exactly one Image text section beneath the first embed of each Screenshot that `sectionFor`
 * returns text for, and no other. Unchanged input comes back unchanged, character for character.
 */
export function withImageText(markdown: string, resolve: Resolve, sectionFor: (path: string) => ImageText | null): string {
  const { lines } = parse(markdown);
  const byLine = new Map<number, ImageText[]>();
  for (const { line, path } of embeds(lines, resolve)) {
    const content = sectionFor(path);
    if (content) byLine.set(line, [...(byLine.get(line) ?? []), content]);
  }
  const out: string[] = [];
  lines.forEach((line, index) => {
    out.push(line);
    const prefix = containerPrefix(line);
    for (const content of byLine.get(index) ?? []) if (prefix !== null) out.push(...sectionLines(prefix, content));
  });
  return out.join('\n');
}

/** The note without any Image text section. */
export function withoutImageText(markdown: string): string {
  return parse(markdown).lines.join('\n');
}

/** How many Image text sections a note holds. */
export function countImageText(markdown: string): number {
  return parse(markdown).sections.length;
}

function sectionLines(prefix: string, content: ImageText): string[] {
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
