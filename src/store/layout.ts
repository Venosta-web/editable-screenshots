// Where the Screenshot store keeps a Screenshot's Original, marks and Frames, as vault paths. Nothing here touches
// Obsidian or the vault; only the store and its tests use it.
import { baseName, isScreenshotPath, parentPath } from '../files';

export interface OriginalPaths {
  /** The folder of Originals beside the image. */
  folder: string;
  /** The unmarked, uncropped image. */
  image: string;
  /** The crop and Marks. */
  marks: string;
}

export function originalPaths(imagePath: string, folderName: string): OriginalPaths {
  const parent = parentPath(imagePath);
  const folder = parent ? `${parent}/${folderName}` : folderName;
  const name = baseName(imagePath);
  return { folder, image: `${folder}/${name}`, marks: `${folder}/${name.replace(/\.[^.]+$/, '')}.json` };
}

/** Include the extension so reviews for panel.png and panel.webp never share a record. */
export function versionsFolder(paths: OriginalPaths): string {
  return paths.image + '.versions';
}

// Settings replace the list on each change. Index it once for vault-wide Screenshot scans.
const previousRoots = new WeakMap<readonly string[], Set<string>>();

/** A previous name is private only under the exact vault roots we remember. */
export function inPreviousOriginals(path: string, folders?: readonly string[]): boolean {
  if (!folders?.length) return false;
  let roots = previousRoots.get(folders);
  if (!roots) {
    roots = new Set(folders.map(folder => folder.normalize('NFC').toLowerCase()));
    previousRoots.set(folders, roots);
  }
  for (let folder = parentPath(path).normalize('NFC').toLowerCase(); folder; folder = parentPath(folder)) {
    if (roots.has(folder)) return true;
  }
  return false;
}

// In a folder of Originals, or in a folder of Frames or Named versions inside one.
export function isInOriginalsFolder(path: string, folderName: string, previous?: readonly string[]): boolean {
  const parent = parentPath(path);
  if (baseName(parent) === folderName || inPreviousOriginals(path, previous)) return true;
  return /\.(frames|versions)$/.test(baseName(parent)) && baseName(parentPath(parent)) === folderName;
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
