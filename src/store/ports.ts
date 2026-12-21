// The two seams below the Screenshot store: where files are kept, and how pixels are drawn. Obsidian and the canvas
// fill them in the plugin; tests fill them with an in-memory vault and a renderer that only records what it drew.
import type { Annotations, Point, Size } from '../marks';
import type { Comparison, ComparisonView, Pair } from '../comparison';
import type { StepStyle } from '../stepStyle';
import type { Pixelation } from '../settings';

/**
 * The vault as the store needs it, by vault path without a leading slash; '' is the vault's root. Originals go through
 * here rather than Obsidian's file index, because an Originals folder may be hidden.
 */
export interface Storage {
  /** Folders a search for Originals folders never enters, such as Obsidian's config folder. */
  readonly skippedFolders: ReadonlySet<string>;
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  write(path: string, text: string): Promise<void>;
  writeBinary(path: string, bytes: ArrayBuffer): Promise<void>;
  /** The files and folders directly inside a folder. */
  list(folder: string): Promise<{ files: string[]; folders: string[] }>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  /** Deletes a file for good. */
  remove(path: string): Promise<void>;
  /** Deletes a folder and everything in it for good. */
  removeFolder(path: string): Promise<void>;
  /** A file or folder into the trash the user chose, so it can still be recovered. Nothing happens when it is missing. */
  trash(path: string): Promise<void>;
  /** The bytes of a Screenshot as the note shows it. */
  readScreenshot(path: string): Promise<ArrayBuffer>;
  /** Create without overwriting. If updating the note fails, roll back the new attachment. */
  createScreenshot(path: string, bytes: ArrayBuffer, insert: () => void | Promise<void>): Promise<void>;
  /** Replaces the bytes of a Screenshot, so every note showing it redraws. */
  modifyScreenshot(path: string, bytes: ArrayBuffer): Promise<void>;
  /** Renames a Screenshot and updates the links to it in every note. */
  renameScreenshot(from: string, to: string): Promise<void>;
}

/** Where one Frame sits on the canvas of a Screenshot sequence, and the number its first Step marker shows. */
export interface FramePlacement {
  canvas: { width: number; height: number };
  offset: { x: number; y: number };
  firstStep: number;
}

/** Everything the store does that needs a canvas. Each method may throw a RenderError. */
export interface Renderer {
  /** The image in `bytes`, for drawing and for its size. The caller closes it. */
  decode(bytes: ArrayBuffer, type: string): Promise<ImageBitmap>;
  /** One lossless Original containing both independently editable sides. */
  pack(images: Pair<ImageBitmap>): Promise<ArrayBuffer>;
  unpack(bytes: ArrayBuffer, sizes: Pair<Size>): Promise<Pair<ImageBitmap>>;
  renderComparison(views: Pair<ComparisonView>, comparison: Comparison): Promise<{ bytes: ArrayBuffer; offsets: Pair<Point> }>;
  /** The Screenshot as the note shows it: the crop with every visible mark drawn in, encoded as `type`. */
  renderShot(image: ImageBitmap, state: Annotations, type: string, firstStep?: number): Promise<ArrayBuffer>;
  /** One Frame of a Screenshot sequence as a still WebP the size of the whole canvas. */
  renderFrame(image: ImageBitmap, state: Annotations, placement: FramePlacement): Promise<ArrayBuffer>;
  /** The Original with its pixelation burned in, uncropped and without other marks, encoded as `type`. */
  burnPixelation(image: ImageBitmap, state: Annotations, type: string): Promise<ArrayBuffer>;
  /** The image as it is, encoded as `type`. */
  reencode(image: ImageBitmap, type: string): Promise<ArrayBuffer>;
}

/** The settings the store reads, at the time of each call. */
export interface StoreSettings {
  /** The name of every Originals folder. */
  originalsFolder: string;
  /** Exact vault paths retained across folder changes, including partial moves. */
  previousOriginalsFolders?: readonly string[];
  pixelation: Pixelation;
  /** The Step style of a Step marker saved before Step markers kept their own. */
  stepFallback: StepStyle;
  /** The colour of a Highlight or Arrow saved before they kept their own. */
  legacyLineColour: string;
}
