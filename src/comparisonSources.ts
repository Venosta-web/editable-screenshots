import { pair, suggestedLayout, type Pair } from './comparison';
import { fingerprintOf } from './fingerprint';
import { defaultInterval } from './sequence';
import type { LoadedScreenshot, ScreenshotStore, Shot } from './store/store';
import { isAnimatedImage, screenshotMime } from './webp';

export interface ComparisonSource {
  path: string;
  version?: string;
  type: string;
  bytes: ArrayBuffer;
  fingerprint: string;
}

export class ComparisonChanged extends Error {}

/** Snapshot exactly what is visible. Never pair an Original or silently take the first Frame. */
export async function comparisonSource(store: ScreenshotStore, path: string, version?: string): Promise<ComparisonSource> {
  if (!store.isScreenshot(path)) throw new ComparisonChanged();
  const bytes = version ? await store.details.version(path, version) : await store.finishedImage(path);
  const data = new Uint8Array(bytes);
  const type = screenshotMime(data);
  if (!type || isAnimatedImage(data)) throw new ComparisonChanged();
  return { path, version, type, bytes, fingerprint: await fingerprintOf(bytes) };
}

/** A new Redaction may have blocked a Named version while the author was editing. */
export async function verifySources(store: ScreenshotStore, sources: Pair<ComparisonSource>): Promise<void> {
  for (const { path, version, fingerprint } of sources) {
    try {
      if ((await comparisonSource(store, path, version)).fingerprint !== fingerprint) throw new ComparisonChanged();
    } catch {
      throw new ComparisonChanged();
    }
  }
}

export async function loadComparison(store: ScreenshotStore, sources: Pair<ComparisonSource>, captions: Pair<string>): Promise<LoadedScreenshot> {
  const frames: Shot[] = [];
  try {
    for (const source of sources) frames.push(await store.frameFromBytes(source.bytes, source.type));
    const layout = suggestedLayout(pair(frames.map(frame => frame.image)));
    return { frames, interval: defaultInterval, comparison: { layout, captions: pair(captions) } };
  } catch (error) {
    for (const frame of frames) frame.image.close();
    throw error;
  }
}
