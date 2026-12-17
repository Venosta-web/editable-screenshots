import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { demuxFrames, isAnimatedImage, isAnimatedPng, isAnimatedWebp, muxAnimated, screenshotMime } from '../src/webp';

// Plain coloured rectangles, 6×4, written by Pillow (libwebp): no screenshot content.
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/webp/${name}`, import.meta.url)));
const red = fixture('red-lossless.webp');
const blue = fixture('blue-lossless-alpha.webp');
const lossy = fixture('red-lossy.webp');
const lossyAlpha = fixture('blue-lossy-alpha.webp');
const canvas = { width: 6, height: 4 };

it('recognises supported image signatures independently of the filename', () => {
  expect(screenshotMime(red)).toBe('image/webp');
  expect(screenshotMime(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
  expect(screenshotMime(Uint8Array.of(0x89, 80, 78, 71, 13, 10, 26, 10))).toBe('image/png');
  expect(screenshotMime(Uint8Array.of(0xff, 0xd8))).toBeNull();
  expect(screenshotMime(new Uint8Array())).toBeNull();
});

const text = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
const le32 = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true);

// The top-level chunk names of a WebP file, checking every size on the way.
function chunkNames(bytes: Uint8Array): string[] {
  expect(text(bytes, 0)).toBe('RIFF');
  expect(le32(bytes, 4)).toBe(bytes.length - 8);
  expect(text(bytes, 8)).toBe('WEBP');
  const names: string[] = [];
  let at = 12;
  while (at < bytes.length) {
    const size = le32(bytes, at + 4);
    names.push(text(bytes, at));
    at += 8 + size + (size % 2);
  }
  expect(at).toBe(bytes.length);
  return names;
}

const sizeOf = (still: Uint8Array) => {
  const [frame] = demuxFrames(still);
  return { width: frame?.width, height: frame?.height };
};

describe('the size of a still', () => {
  it('is read from lossless and lossy stills', () => {
    expect(sizeOf(red)).toEqual(canvas);
    expect(sizeOf(lossy)).toEqual(canvas);
    expect(sizeOf(lossyAlpha)).toEqual(canvas);
  });
  it('is refused for what is not WebP', () => {
    expect(() => sizeOf(fixture('still.png'))).toThrow('Not a WebP image');
  });
});

describe('muxAnimated', () => {
  it('writes an extended header, the loop and one frame chunk per still', () => {
    const animated = muxAnimated([red, blue, red], canvas, 2000);
    expect(chunkNames(animated)).toEqual(['VP8X', 'ANIM', 'ANMF', 'ANMF', 'ANMF']);
    // Alpha and animation flags, canvas size minus one.
    expect(animated[20]).toBe(0x12);
    expect(animated.subarray(24, 30)).toEqual(Uint8Array.of(5, 0, 0, 3, 0, 0));
    // Transparent background, loop count 0 (forever).
    expect(animated.subarray(38, 44)).toEqual(new Uint8Array(6));
  });

  it('gives every frame the interval and draws it without blending', () => {
    const frames = demuxFrames(muxAnimated([red, blue], canvas, 1500));
    expect(frames.map(({ duration, x, y, width, height }) => ({ duration, x, y, width, height }))).toEqual([
      { duration: 1500, x: 0, y: 0, ...canvas },
      { duration: 1500, x: 0, y: 0, ...canvas },
    ]);
  });

  it('keeps each still’s image data byte for byte', () => {
    const frames = demuxFrames(muxAnimated([red, blue], canvas, 2000));
    expect(frames.map((frame) => frame.image)).toEqual([red, blue]);
  });

  it('keeps the alpha of a lossy still', () => {
    const [frame] = demuxFrames(muxAnimated([lossyAlpha], canvas, 2000));
    expect(chunkNames(frame!.image)).toEqual(['VP8X', 'ALPH', 'VP8 ']);
  });

  it('pads odd chunks to an even length', () => {
    // The red still's VP8L chunk is 15 bytes long.
    expect(le32(red, 16) % 2).toBe(1);
    expect(() => chunkNames(muxAnimated([red, red], canvas, 2000))).not.toThrow();
  });

  it('refuses a frame that does not fill the canvas, and an empty list', () => {
    expect(() => muxAnimated([red], { width: 8, height: 4 }, 2000)).toThrow('does not fill');
    expect(() => muxAnimated([], canvas, 2000)).toThrow('at least one frame');
  });

  it('refuses an animated still', () => {
    expect(() => muxAnimated([fixture('animated.webp')], canvas, 2000)).toThrow('animated');
  });
});

describe('demuxFrames', () => {
  it('reads the frames and timings of an animated WebP libwebp wrote', () => {
    const frames = demuxFrames(fixture('animated.webp'));
    expect(frames.map((frame) => frame.duration)).toEqual([300, 700]);
    expect(frames.every((frame) => sizeOf(frame.image).width === 6)).toBe(true);
  });
  it('returns a still WebP as its only frame', () => {
    expect(demuxFrames(red)).toEqual([{ image: red, ...canvas, x: 0, y: 0, duration: 0 }]);
  });
  it('refuses a cut-off file', () => {
    expect(() => demuxFrames(fixture('animated.webp').subarray(0, 60))).toThrow();
  });
});

describe('isAnimatedImage', () => {
  it('tells animated WebP and PNG from still ones', () => {
    expect(isAnimatedWebp(fixture('animated.webp'))).toBe(true);
    expect(isAnimatedWebp(muxAnimated([red], canvas, 2000))).toBe(true);
    expect(isAnimatedWebp(red)).toBe(false);
    expect(isAnimatedWebp(lossyAlpha)).toBe(false);
    expect(isAnimatedPng(fixture('animated.png'))).toBe(true);
    expect(isAnimatedPng(fixture('still.png'))).toBe(false);
    expect(isAnimatedImage(fixture('animated.png'))).toBe(true);
    expect(isAnimatedImage(fixture('animated.webp'))).toBe(true);
    expect(isAnimatedImage(red)).toBe(false);
  });
  it('counts anything unreadable as still', () => {
    expect(isAnimatedImage(new Uint8Array(0))).toBe(false);
    expect(isAnimatedImage(Uint8Array.from('RIFF....WEBP', (c) => c.charCodeAt(0)))).toBe(false);
    expect(isAnimatedImage(Uint8Array.of(0xff, 0xd8, 0xff))).toBe(false);
  });
});
