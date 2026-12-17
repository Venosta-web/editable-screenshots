import { baseName, isScreenshotPath } from './files';
import type { Strings } from './i18n';
import { embedLinksAt, exportSource, type Resolve } from './imageText';

export interface PortableImage {
  /** Vault path of the finished attachment. Never load the editor's Original for export. */
  source: string;
  name: string;
}

export interface PortableExport {
  folder: string;
  markdown: string;
  images: PortableImage[];
  missing: string[];
  excluded: string[];
}

// Make a single path component usable on Windows, macOS and Linux. Leave room for a suffix and extension.
function portableStem(name: string): string {
  const clean = Array.from(name.normalize('NFC')).filter((c) => c.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(c))
    .slice(0, 60).join('').replace(/^[. ]+|[. ]+$/g, '') || 'guide';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? '_' + clean : clean;
}

function imageName(path: string, used: Set<string>): string {
  const file = baseName(path);
  const dot = file.lastIndexOf('.');
  const stem = portableStem(file.slice(0, dot));
  const extension = file.slice(dot);
  let name = stem + extension;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem}-${n}${extension}`;
  used.add(name.toLowerCase());
  return name;
}

/** Reject private subtrees even when an author explicitly embeds a historical image. */
function privatePath(path: string, originalsFolder: string): boolean {
  const originals = originalsFolder.normalize('NFC').toLowerCase();
  return path.normalize('NFC').split('/').slice(0, -1).some((folder) => folder.toLowerCase() === originals
    || /^\.[^.]/.test(folder) || /^(?:_originals|_?versions|named versions|.*\.(?:frames|versions))$/i.test(folder));
}

function imageLink(original: string, result: PortableImage | string): string {
  const embed = embedLinksAt(original)[0]!;
  const alias = embed.wiki && original.slice(3, -2).split('|')[1]?.trim();
  const escape = (text: string) => text.replace(/[\\[\]`*_<>|]/g, '\\$&');
  const label = alias && !/^\d+(?:x\d+)?$/.test(alias) ? escape(alias) : '';
  if (typeof result === 'string') {
    // Keep instructions in an authored label even when the image needs a placeholder.
    const alt = embed.wiki ? label : original.slice(2, original.lastIndexOf('](', embed.start));
    return alt ? `${alt} ${result}` : result;
  }
  const url = 'images/' + encodeURIComponent(result.name).replace(/\(/g, '%28').replace(/\)/g, '%29');
  if (!embed.wiki) {
    // Replace just the destination, retaining authored alt text, angle brackets and optional title.
    return original.slice(0, embed.start) + url + original.slice(embed.start + embed.destination.length);
  }
  return `![${label || escape(baseName(result.source))}](${url})`;
}

/** Plan the complete output before choosing a destination. Repetitions share the resolved vault file. */
export function planExport(note: string, text: string, resolve: Resolve, originalsFolder: string,
  t: Pick<Strings, 'exportMissingImage' | 'exportExcludedImage'>): PortableExport {
  const lines = text.split(/\r?\n/);
  const { embeds, generated } = exportSource(lines);
  const images = new Map<string, PortableImage>();
  const used = new Set<string>();
  const missing = new Set<string>(), excluded = new Set<string>();
  const replacements: { line: number; ch: number; length: number; replacement: string }[] = [];
  for (const { line, ch, link, original } of embeds) {
    const path = resolve(link);
    let result: PortableImage | string;
    if (privatePath(link, originalsFolder) || (path && (privatePath(path, originalsFolder) || !isScreenshotPath(path)))) {
      excluded.add(link);
      result = t.exportExcludedImage;
    } else if (!path) {
      missing.add(link);
      result = t.exportMissingImage;
    } else {
      let image = images.get(path);
      if (!image) {
        image = { source: path, name: imageName(path, used) };
        images.set(path, image);
      }
      result = image;
    }
    replacements.push({ line, ch, length: original.length, replacement: imageLink(original, result) });
  }
  // Apply edits right to left so adjacent embeds keep their original columns.
  for (const { line, ch, length, replacement } of replacements.reverse()) {
    const source = lines[line]!;
    lines[line] = source.slice(0, ch) + replacement + source.slice(ch + length);
  }
  return {
    folder: portableStem(baseName(note).replace(/\.md$/i, '')),
    markdown: lines.filter((_, i) => !generated.has(i)).join(text.includes('\r\n') ? '\r\n' : '\n'),
    images: [...images.values()], missing: [...missing], excluded: [...excluded],
  };
}
