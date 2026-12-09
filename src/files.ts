// Where an Original lives and what a pasted screenshot is called. Nothing here touches Obsidian.

export const screenshotTypes = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'],
]);
/** The MIME type an image file has by its extension; PNG for anything unknown. */
export function imageType(path: string): string {
  return screenshotTypes.get(path.slice(path.lastIndexOf('.') + 1).toLowerCase()) ?? 'image/png';
}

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

export const sequenceRecordName = 'sequence.json';

// The `sequence.json` a folder of Frames would hold.
export function sequenceRecordIn(framesFolder: string): string {
  return `${framesFolder}/${sequenceRecordName}`;
}

/**
 * The folder of a Screenshot sequence's Frames: a folder of its own, beside the marks JSON under the same name, which
 * plugin versions without Screenshot sequences never read or rewrite (ADR 0014). Null for an image that can't be a
 * Screenshot sequence: only a WebP can, so `shot.png` beside the sequence `shot.webp` never takes its Frames.
 */
export function framesPaths(originals: OriginalPaths): FramesPaths | null {
  if (!/\.webp$/i.test(originals.image)) return null;
  const folder = originals.marks.replace(/\.json$/, '.frames');
  return { folder, record: sequenceRecordIn(folder) };
}

export function isSequenceRecord(path: string): boolean {
  return baseName(path) === sequenceRecordName && baseName(parentPath(path)).endsWith('.frames');
}

// Where the Screenshot sequence of a `sequence.json` lives: beside the folder of Originals, always a WebP.
export function screenshotForFrames(recordPath: string): string {
  const frames = parentPath(recordPath);
  const parent = parentPath(parentPath(frames));
  const name = `${baseName(frames).replace(/\.frames$/, '')}.webp`;
  return parent ? `${parent}/${name}` : name;
}

// The Original paths of the Screenshot sequence a `sequence.json` belongs to, in the folder of Originals it lies in.
export function originalPathsForFrames(recordPath: string): OriginalPaths {
  const originalsFolder = baseName(parentPath(parentPath(recordPath)));
  return originalPaths(screenshotForFrames(recordPath), originalsFolder);
}

/** An Original whose pixelation is not burned in yet: a plain Screenshot's, or one Frame's of a Screenshot sequence. */
export type ClearOriginal = { marks: string } | { record: string; frameId: string };

/**
 * The path a Screenshot takes when it becomes a Screenshot sequence: its name with `.webp`, numbered like Obsidian
 * numbers a copy when that path is taken.
 */
export async function sequencePathFor(
  folder: string, baseName: string, taken: (path: string) => Promise<boolean>,
): Promise<string> {
  const prefix = folder ? `${folder}/` : '';
  let target = `${prefix}${baseName}.webp`;
  for (let count = 1; await taken(target); count++) target = `${prefix}${baseName} ${count}.webp`;
  return target;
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
