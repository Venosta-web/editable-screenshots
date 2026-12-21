import { baseName, parentPath } from '../files';
import { screenshotForFrames } from './layout';
import type { FileIssue, OriginalGroup } from './originals';
import type { Storage } from './ports';

export interface FrameLabel {
  name: string;
  number: number;
  total: number;
}

export interface BurnInDetails {
  readonly issues: ReadonlyMap<string, FileIssue>;
  readonly frames: ReadonlyMap<string, FrameLabel>;
}

export const comparePaths = new Intl.Collator(undefined, { numeric: true }).compare;

// Names can be opaque, randomly generated IDs. Keep frames in their actual sequence order.
export function compareOriginals(frames: BurnInDetails['frames']) {
  return (a: string, b: string): number => {
    const first = frames.get(a);
    const second = frames.get(b);
    if (first && second && parentPath(a) === parentPath(b)) return first.number - second.number;
    return comparePaths(a, b);
  };
}

// A sequence record stores its stem. Preserve the actual WebP extension where the screenshot still exists.
// Resolve it once per directory, before presenting filenames, without reading any image bytes.
export async function frameLabels(storage: Storage, groups: OriginalGroup[]): Promise<Map<string, FrameLabel>> {
  const labels = new Map<string, FrameLabel>();
  const directories = new Map<string, Map<string, string>>();
  for (const group of groups) {
    if (!group.clearFrames.length) continue;
    const screenshot = screenshotForFrames(group.record);
    const directory = parentPath(screenshot);
    let names = directories.get(directory);
    if (!names) {
      names = new Map();
      for (const path of (await storage.list(directory)).files) {
        if (!/\.webp$/i.test(path)) continue;
        const canonical = path.replace(/\.webp$/i, '.webp');
        if (!names.has(canonical) || canonical === path) names.set(canonical, baseName(path));
      }
      directories.set(directory, names);
    }
    const name = names.get(screenshot) ?? baseName(screenshot);
    for (const { index } of group.clearFrames) {
      labels.set(group.images[index]!, { name, number: index + 1, total: group.images.length });
    }
  }
  return labels;
}

export class ReviewError extends Error {
  constructor(readonly issue: FileIssue, cause?: unknown) {
    super(issue.reason, { cause });
  }
}

export function problem(error: unknown, fallback: FileIssue['reason']): FileIssue {
  return error instanceof ReviewError ? error.issue : { reason: fallback };
}
