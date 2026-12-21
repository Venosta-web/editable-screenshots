import { baseName, imageType, isScreenshotPath } from './files';
import type { Strings } from './i18n';
import { containerPrefix, embedLinksAt, exportSource, type ExportSection, type Resolve } from './imageText';
import { IncompleteSequence, sequenceImages, type ExportSequence, type SequenceMode } from './sequenceExport';
import { inPreviousOriginals } from './store/layout';
import { screenshotMime } from './webp';

export interface PortableImage {
  /** Vault path of the finished attachment. Never load the editor's Original for export. */
  source: string;
  names: string[];
  sequence?: ExportSequence;
}

export interface ReviewPosition {
  line: number;
  ch: number;
}

export interface PortableExport {
  folder: string;
  markdown: string;
  images: PortableImage[];
  mode: SequenceMode;
  missing: string[];
  excluded: string[];
  /** Source locations for returning to this guide. Only markdown and images go to the destination. */
  review: {
    note: string;
    locations: ReadonlyMap<string, ReviewPosition>;
    placeholders: ReadonlyMap<string, ReviewPosition>;
    sections: readonly ExportSection[];
  };
}

export interface ExportFile {
  directory: 'images' | '';
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

/** Both destinations consume these exact files in order, one finished image or Frame at a time. */
export async function* exportFiles(plan: PortableExport, read: (source: string) => Promise<ArrayBuffer>,
  signal: AbortSignal, progress: (name: string, done: number) => void): AsyncGenerator<ExportFile> {
  let done = 0;
  for (const { source, names, sequence } of plan.images) {
    signal.throwIfAborted();
    progress(names[0]!, done);
    signal.throwIfAborted();
    const attachment = await read(source).catch((error: unknown) => {
      if (sequence) throw new IncompleteSequence(source);
      throw error;
    });
    signal.throwIfAborted();
    const outputs = sequence ? sequenceImages(source, attachment, sequence, plan.mode, signal) : [attachment];
    let index = 0;
    for await (const bytes of outputs) {
      signal.throwIfAborted();
      const name = names[index++];
      if (!name) throw new IncompleteSequence(source);
      const data = new Uint8Array(bytes);
      if (screenshotMime(data) !== imageType(name)) throw new Error('Unexpected image format');
      yield { directory: 'images', name, data };
      done++;
      if (index < names.length) progress(names[index]!, done);
    }
    if (index !== names.length) throw new IncompleteSequence(source, index + 1);
  }
  signal.throwIfAborted();
  const name = plan.folder + '.md';
  progress(name, done);
  signal.throwIfAborted();
  yield { directory: '', name, data: new TextEncoder().encode(plan.markdown) };
}

// Make a single path component usable on Windows, macOS and Linux. Leave room for a suffix and extension.
function portableStem(name: string, limit = 60): string {
  const clean = Array.from(name.normalize('NFC')).filter((c) => c.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(c))
    .slice(0, limit).join('').replace(/^[. ]+|[. ]+$/g, '') || 'guide';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? '_' + clean : clean;
}

function imageName(path: string, used: Set<string>, suffix = ''): string {
  const file = baseName(path);
  const dot = file.lastIndexOf('.');
  const stem = portableStem(file.slice(0, dot), 60 - Math.ceil(suffix.length / 4)) + suffix;
  const extension = suffix ? '.png' : file.slice(dot);
  let name = stem + extension;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem}-${n}${extension}`;
  used.add(name.toLowerCase());
  return name;
}

/** Reject private subtrees even when an author explicitly embeds a historical image. */
function privatePath(path: string, originalsFolder: string, previous: readonly string[]): boolean {
  if (inPreviousOriginals(path, previous)) return true;
  const originals = originalsFolder.normalize('NFC').toLowerCase();
  return path.normalize('NFC').split('/').slice(0, -1).some((folder) => folder.toLowerCase() === originals
    || /^\.[^.]/.test(folder) || /^(?:_originals|_?versions|named versions|.*\.(?:frames|versions))$/i.test(folder));
}

function imageLink(original: string, result: PortableImage | string, separator: string): string {
  const embed = embedLinksAt(original)[0]!;
  const alias = embed.wiki && original.slice(3, -2).split('|')[1]?.trim();
  const escape = (text: string) => text.replace(/[\\[\]`*_<>|]/g, '\\$&');
  const label = alias && !/^\d+(?:x\d+)?$/.test(alias) ? escape(alias) : '';
  if (typeof result === 'string') {
    // Keep instructions in an authored label even when the image needs a placeholder.
    const alt = embed.wiki ? label : original.slice(2, original.lastIndexOf('](', embed.start));
    return alt ? `${alt} ${result}` : result;
  }
  return result.names.map((name) => {
    const url = 'images/' + encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29');
    if (!embed.wiki) {
      // Replace just the destination, retaining authored alt text, angle brackets and optional title.
      return original.slice(0, embed.start) + url + original.slice(embed.start + embed.destination.length);
    }
    return `![${label || escape(result.names.length > 1 ? name : baseName(result.source))}](${url})`;
  }).join(separator);
}

function output(source: string, sequence: ExportSequence | undefined, mode: SequenceMode, used: Set<string>): PortableImage {
  if (!sequence) return { source, names: [imageName(source, used)] };
  const names = mode === 'stills'
    ? Array.from({ length: sequence.count }, (_, i) =>
      imageName(source, used, '-frame-' + String(i + 1).padStart(String(sequence.count).length, '0')))
    : [imageName(source, used, mode === 'sheet' ? '-sheet' : '')];
  return { source, names, sequence };
}

/** Resolve the note once. Layout changes keep the same text and attachments as the initial preview. */
export function prepareGuide(note: string, text: string, resolve: Resolve, originalsFolder: string,
  t: Pick<Strings, 'exportMissingImage' | 'exportExcludedImage'>, previous: readonly string[] = []) {
  const originalLines = text.split(/\r?\n/);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const { embeds, generated, sections } = exportSource(originalLines);
  // A raw link in this note can look identical to a different attachment's vault path.
  const locations = new Map<string, ReviewPosition>(), placeholders = new Map<string, ReviewPosition>();
  const resolved = embeds.map(embed => {
    const { link, line, ch } = embed;
    const path = resolve(link);
    const blocked = privatePath(link, originalsFolder, previous)
      || (path && (privatePath(path, originalsFolder, previous) || !isScreenshotPath(path)));
    if (blocked || !path) {
      if (!placeholders.has(link)) placeholders.set(link, { line, ch });
    } else if (!locations.has(path)) locations.set(path, { line, ch });
    return { ...embed, path, blocked };
  });
  return function planExport(mode: SequenceMode = 'animated', sequences?: ReadonlyMap<string, ExportSequence>): PortableExport {
    const lines = originalLines.slice();
    const images = new Map<string, PortableImage>();
    const used = new Set<string>();
    const missing = new Set<string>(), excluded = new Set<string>();
    const replacements: { line: number; ch: number; length: number; replacement: string }[] = [];
    for (const { line, ch, link, original, path, blocked } of resolved) {
      let result: PortableImage | string;
      if (blocked) {
        excluded.add(link);
        result = t.exportExcludedImage;
      } else if (!path) {
        missing.add(link);
        result = t.exportMissingImage;
      } else {
        let image = images.get(path);
        if (!image) {
          image = output(path, sequences?.get(path), mode, used);
          images.set(path, image);
        }
        result = image;
      }
      const prefix = containerPrefix(lines[line]!);
      // Keep an expanded embed inside its quote, list item or table cell.
      const separator = prefix === null ? '<br>' : '  ' + newline + prefix;
      replacements.push({ line, ch, length: original.length, replacement: imageLink(original, result, separator) });
    }
    // Apply edits right to left so adjacent embeds keep their original columns.
    for (const { line, ch, length, replacement } of replacements.reverse()) {
      const source = lines[line]!;
      lines[line] = source.slice(0, ch) + replacement + source.slice(ch + length);
    }
    return {
      folder: portableStem(baseName(note).replace(/\.md$/i, '')),
      markdown: lines.filter((_, i) => !generated.has(i)).join(newline),
      images: [...images.values()], mode, missing: [...missing], excluded: [...excluded],
      review: { note, locations, placeholders, sections },
    };
  };
}
