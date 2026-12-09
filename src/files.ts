// Where an Original lives and what a pasted screenshot is called. Nothing here touches Obsidian.

export const screenshotTypes = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'],
]);
export const pastedExtensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);

// Obsidian's own name for a pasted image.
export const pastedImageName = /^Pasted image \d{14}( \d+)?$/;

// The name Obsidian would give an image pasted at this local time, as `Pasted image YYYYMMDDHHmmss`.
export function pastedImageBaseName(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`
    + `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `Pasted image ${stamp}`;
}

const forbiddenCharacters = ['\\', '/', ':', '*', '?', '"', '<', '>', '|', '#', '^', '[', ']'];

export interface OriginalPaths {
  /** The folder of Originals beside the image. */
  folder: string;
  /** The unmarked, uncropped image. */
  image: string;
  /** The crop and Marks. */
  marks: string;
}

export function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function originalPaths(imagePath: string, folderName: string): OriginalPaths {
  const parent = parentPath(imagePath);
  const folder = parent ? `${parent}/${folderName}` : folderName;
  const name = baseName(imagePath);
  return { folder, image: `${folder}/${name}`, marks: `${folder}/${name.replace(/\.[^.]+$/, '')}.json` };
}

// In a folder of Originals, or in the folder of a Screenshot sequence's Frames inside one.
export function isInOriginalsFolder(path: string, folderName: string): boolean {
  const parent = parentPath(path);
  if (baseName(parent) === folderName) return true;
  return baseName(parent).endsWith('.frames') && baseName(parentPath(parent)) === folderName;
}

export interface FramesPaths {
  /** The folder of a Screenshot sequence's Frames, inside the folder of Originals. */
  folder: string;
  /** The Frames' order, interval, marks and the sequence's Fingerprint. */
  record: string;
}

// A folder of its own, which plugin versions without Screenshot sequences never read or rewrite (ADR 0013).
// Null for an image that can't be a Screenshot sequence.
export function framesPaths(imagePath: string, folderName: string): FramesPaths | null {
  return framesPathsOf(originalPaths(imagePath, folderName));
}

// Beside the marks JSON, under the same name. Only a WebP can be a Screenshot sequence, so `shot.png` beside the
// sequence `shot.webp` never takes that sequence's Frames for its own.
export function framesPathsOf(paths: OriginalPaths): FramesPaths | null {
  if (!/\.webp$/i.test(paths.image)) return null;
  const folder = paths.marks.replace(/\.json$/, '.frames');
  return { folder, record: `${folder}/sequence.json` };
}

export function isSequenceRecord(path: string): boolean {
  return baseName(path) === 'sequence.json' && baseName(parentPath(path)).endsWith('.frames');
}

// Where the Screenshot sequence of a `sequence.json` lives: beside the folder of Originals, always a WebP.
export function screenshotForFrames(recordPath: string): string {
  const frames = parentPath(recordPath);
  const parent = parentPath(parentPath(frames));
  const name = `${baseName(frames).replace(/\.frames$/, '')}.webp`;
  return parent ? `${parent}/${name}` : name;
}

export function isScreenshotPath(path: string): boolean {
  const extension = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1).toLowerCase() : '';
  return screenshotTypes.has(extension);
}

// A folder name for Originals: one path segment, no characters Obsidian or Windows refuse.
export function validFolderName(name: string): boolean {
  const trimmed = name.trim();
  return Boolean(trimmed) && trimmed !== '.' && trimmed !== '..' && trimmed === name
    && !forbiddenCharacters.some((character) => trimmed.includes(character));
}

export function fileNamePart(text: string): string {
  return text.replace(/[*_`]/g, '').split('').filter((character) => !forbiddenCharacters.includes(character)).join('')
    .replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '');
}

// Headings by line, skipping frontmatter and fenced code, where `# ` starts a comment instead.
function headingLines(lines: string[]): Map<number, string> {
  const headings = new Map<number, string>();
  let fence: string | null = null;
  let start = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((text, index) => index > 0 && text.trim() === '---');
    if (end > 0) start = end + 1;
  }
  for (let index = start; index < lines.length; index++) {
    const text = lines[index] ?? '';
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const heading = /^#{1,6}[ \t]+(.+?)[ \t#]*$/.exec(text);
    if (heading?.[1]) headings.set(index, heading[1]);
  }
  return headings;
}

// `<Note title> – <Heading>` after the nearest heading above the image, or the note title alone.
export function screenshotBaseName(noteTitle: string, markdown: string, line: number): string {
  const title = fileNamePart(noteTitle) || 'Screenshot';
  const lines = markdown.split('\n');
  const headings = headingLines(lines);
  for (let index = Math.min(line, lines.length - 1); index >= 0; index--) {
    const heading = headings.get(index);
    if (heading === undefined) continue;
    const section = fileNamePart(heading);
    return section && section !== title ? `${title} – ${section}` : title;
  }
  return title;
}

// The Original among a folder's files that belongs to this marks JSON: same name, an image extension.
export function originalForMarks(marksPath: string, folderFiles: string[]): string | null {
  const stem = baseName(marksPath).replace(/\.json$/i, '');
  return folderFiles.find((path) => isScreenshotPath(path) && baseName(path).replace(/\.[^.]+$/, '') === stem
    && parentPath(path) === parentPath(marksPath)) ?? null;
}

// Where the Screenshot of an Original lives: beside the folder of Originals, under the same name.
export function screenshotForOriginal(originalPath: string): string {
  const parent = parentPath(parentPath(originalPath));
  return parent ? `${parent}/${baseName(originalPath)}` : baseName(originalPath);
}
