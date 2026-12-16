import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  areaPixels, measureXHeight, ocrScale, prepareForOcr, resize, tesseractPrepare, textFromLines, toGray, toRgba, windowsPrepare, type Gray,
  type PrepareOptions,
} from '../src/ocr/prepare';
import { encodedCommand, parseAnswer, windowsLanguagePrefixes, windowsOcrScript } from '../src/ocr/windowsOcr';

describe('ocrScale', () => {
  const options: PrepareOptions = { targetSide: 2400, xHeight: 18, maxScale: 4, maxSide: 6000, maxPixels: 16_000_000, invertDark: true };

  it('scales so the text reaches the x-height, whatever the size of the image', () => {
    expect(ocrScale(1440, 720, 6, options)).toBe(3);
    expect(ocrScale(1920, 1080, 9, options)).toBe(2);
  });
  it('never enlarges less than the size of the image asks for', () => {
    expect(ocrScale(800, 600, 12, options)).toBe(3);
  });
  it('leaves large text at its size, and enlarges tiny text at most to the maximum scale', () => {
    expect(ocrScale(3000, 2000, 36, options)).toBe(1);
    expect(ocrScale(1000, 750, 3, options)).toBe(4);
  });
  it('scales by the size of the image alone for an engine without a text height', () => {
    const bySize: PrepareOptions = { ...options, xHeight: null, maxScale: 2 };
    expect(ocrScale(1920, 1080, 6, bySize)).toBe(1.25);
    expect(ocrScale(300, 200, 12, bySize)).toBe(2);
  });
  it('scales by the size of the image when it shows no text', () => {
    expect(ocrScale(1200, 800, null, options)).toBe(2);
    expect(ocrScale(3000, 1000, null, options)).toBe(1);
  });
  it('keeps the longest side within its limit', () => {
    expect(ocrScale(3000, 1000, 6, options)).toBe(2);
    expect(ocrScale(8000, 1000, null, options)).toBe(0.75);
  });
  it('keeps the number of pixels within its limit', () => {
    const scale = ocrScale(1920, 1080, 6, options);
    expect(scale).toBeLessThan(3);
    expect(Math.round(1920 * scale) * Math.round(1080 * scale)).toBeLessThanOrEqual(16_000_000);
    expect(Math.round(1920 * scale) * Math.round(1080 * scale)).toBeGreaterThan(15_900_000);
  });
  it('keeps Windows OCR under its 10,000 pixel limit', () => {
    expect(ocrScale(3999, 100, 4, windowsPrepare) * 3999).toBeLessThanOrEqual(9000);
  });
});

// A gray image of `background` with `ink` glyphs: one box per entry of `glyphs`, `[width, height]`, side by side on
// lines `lineHeight` apart.
function page(glyphs: [number, number][], { ink = 30, background = 245, width = 200, lineHeight = 20 } = {}): Gray {
  const height = lineHeight * Math.ceil(glyphs.length / 10) + lineHeight;
  const data = new Uint8ClampedArray(width * height).fill(background);
  glyphs.forEach(([w, h], i) => {
    const left = 10 + (i % 10) * 18;
    const bottom = lineHeight * (Math.floor(i / 10) + 1);
    for (let y = bottom - h; y < bottom; y++) for (let x = left; x < left + w; x++) data[y * width + x] = ink;
  });
  return { width, height, data };
}

describe('measureXHeight', () => {
  it('measures the height of most glyphs, as the x-height of lowercase text', () => {
    // 'a', 'e', 'o' and friends 7 pixels high; a few ascenders and capitals 10.
    const glyphs: [number, number][] = [...Array<[number, number]>(14).fill([5, 7]), ...Array<[number, number]>(6).fill([2, 10])];
    expect(measureXHeight(page(glyphs))).toBe(7);
  });
  it('reads light text on a dark theme alike', () => {
    expect(measureXHeight(page(Array<[number, number]>(12).fill([4, 9]), { ink: 230, background: 30 }))).toBe(9);
  });
  it('ignores rules and borders', () => {
    const image = page(Array<[number, number]>(10).fill([4, 6]));
    for (let x = 0; x < image.width; x++) image.data[(image.height - 3) * image.width + x] = 30;
    for (let y = 0; y < image.height; y++) image.data[y * image.width + 195] = 30;
    expect(measureXHeight(image)).toBe(6);
  });
  it('is null without text', () => {
    expect(measureXHeight(page([]))).toBeNull();
  });
  it('is null for a dithered, photo-like image, so its noise neither passes for text nor takes long to measure', () => {
    // Every other column inked in strokes 5 pixels high: each stroke alone would pass for a glyph.
    const image = page([], { width: 400 });
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x += 2) if (y % 6 !== 5) image.data[y * image.width + x] = 30;
    expect(measureXHeight(image)).toBeNull();
  });
  it('finds the x-height of 11 pixel interface text in a full-window Screenshot', () => {
    const png = PNG.sync.read(readFileSync(new URL('./fixtures/ocr/21-dense-full-window.png', import.meta.url)));
    // Segoe UI's x-height is half its size: 5.5 pixels, which antialiasing rounds to 6.
    expect(measureXHeight(toGray({ width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) }))).toBe(6);
  });
});

describe('prepareForOcr', () => {
  it('turns transparent pixels white and colours gray', () => {
    const gray = toGray({ width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 255]) });
    expect([...gray.data]).toEqual([255, 76]);
  });
  it('resizes without shifting flat areas', () => {
    const image = { width: 4, height: 2, data: new Uint8ClampedArray([10, 10, 200, 200, 10, 10, 200, 200]) };
    const big = resize(image, 8, 4);
    expect(big.data[0]).toBe(10);
    expect(big.data[7]).toBe(200);
    expect(big.data.length).toBe(32);
  });
  it('keeps the same clamped edge pixels and Float32 rounding when enlarging and shrinking', () => {
    // Reference bytes from the full-image two-pass filter.
    const small = { width: 3, height: 3, data: Uint8ClampedArray.of(0, 200, 255, 255, 0, 45, 20, 220, 10) };
    expect([...resize(small, 5, 6).data]).toEqual([
      0, 67, 214, 255, 255,
      51, 91, 154, 196, 217,
      232, 143, 25, 56, 94,
      238, 152, 31, 17, 23,
      68, 118, 171, 76, 2,
      0, 102, 235, 104, 0,
    ]);
    const large = { width: 9, height: 12, data: Uint8ClampedArray.from({ length: 108 }, (_, i) => (i * 31) % 256) };
    expect([...resize(large, 4, 3).data]).toEqual([53, 128, 193, 121, 155, 183, 91, 90, 161, 75, 113, 191]);
  });
  it('gives the scaled size', () => {
    const prepared = prepareForOcr({ width: 100, height: 50, data: new Uint8ClampedArray(100 * 50 * 4).fill(255) }, windowsPrepare);
    expect([prepared.width, prepared.height]).toEqual([200, 100]);
  });
  it('enlarges a wide Screenshot with small text for Tesseract as far as its text needs', () => {
    // 1600 pixels wide would be enlarged 1.5× by its size; text 6 pixels high needs 3×.
    const prepared = prepareForOcr(toRgba(page(Array<[number, number]>(10).fill([4, 6]), { width: 1600 })), tesseractPrepare);
    expect([prepared.width, prepared.height]).toEqual([4800, 120]);
  });

  // The shade the engine gets at the centre of a glyph and at a point of the background, given in the image's pixels.
  const inkAndBackground = (image: Gray, options: PrepareOptions, glyphAt = [12, 15], paperAt = [0, 0]) => {
    const prepared = prepareForOcr(toRgba(image), options);
    const scale = prepared.width / image.width;
    const at = ([x = 0, y = 0]: number[]) => prepared.data[Math.round(y * scale) * prepared.width + Math.round(x * scale)] ?? 0;
    return { ink: at(glyphAt), background: at(paperAt) };
  };
  const glyphs = Array<[number, number]>(20).fill([4, 9]);

  it('turns light text on a dark theme into dark text on white for Tesseract', () => {
    const { ink, background } = inkAndBackground(page(glyphs, { ink: 230, background: 30 }), tesseractPrepare);
    expect(ink).toBeLessThan(40);
    expect(background).toBeGreaterThan(245);
  });
  it('turns every panel of a dark theme white, whatever its shade', () => {
    // The right half is a lighter panel, as a dark theme's sidebar or dialog.
    const image = page(glyphs, { ink: 230, background: 30 });
    for (let i = 0; i < image.data.length; i++) if (i % image.width >= 96 && image.data[i] === 30) image.data[i] = 64;
    const left = inkAndBackground(image, tesseractPrepare, [12, 15], [40, 3]);
    const right = inkAndBackground(image, tesseractPrepare, [102, 15], [160, 3]);
    expect([left.ink, right.ink].every((ink) => ink < 40)).toBe(true);
    expect([left.background, right.background].every((background) => background > 245)).toBe(true);
  });
  it('keeps the text of a light panel in a dark theme', () => {
    // A light dialog with dark text over the right part of a dark theme.
    const image = page(glyphs, { ink: 230, background: 30, width: 400 });
    for (let y = 0; y < image.height; y++) for (let x = 250; x < 400; x++) image.data[y * image.width + x] = 240;
    for (let y = 6; y < 15; y++) for (let x = 300; x < 304; x++) image.data[y * image.width + x] = 30;
    const { ink, background } = inkAndBackground(image, tesseractPrepare, [302, 11], [380, 30]);
    expect(Math.abs(ink - background)).toBeGreaterThan(150);
  });
  it('leaves a dark theme as it is for Windows OCR, which reads it as well', () => {
    const { ink, background } = inkAndBackground(page(glyphs, { ink: 230, background: 30 }), windowsPrepare);
    expect(ink).toBeGreaterThan(210);
    expect(background).toBeLessThan(40);
  });
  it('leaves dark text on a light page as it is', () => {
    const { ink, background } = inkAndBackground(page(glyphs), tesseractPrepare);
    expect(ink).toBeLessThan(40);
    expect(background).toBeGreaterThan(240);
  });
});

describe('textFromLines', () => {
  it('leaves out uncertain words and empty lines', () => {
    const lines = [[{ text: 'App-Kennwort', confidence: 91 }, { text: 'benennen', confidence: 88 }], [{ text: 'Sior-Ins', confidence: 22 }]];
    expect(textFromLines(lines, 40)).toBe('App-Kennwort benennen');
  });

  // Each line as Tesseract read it: words with their confidence.
  const line = (...words: [string, number][]) => words.map(([text, confidence]) => ({ text, confidence }));

  it('drops a line read from icons, whose words are all uncertain', () => {
    const lines = [line(['Export', 96], ['options', 95]), line(['8', 76], ['U8', 48], ['03', 48]), line(['Include', 96], ['preview', 96])];
    expect(textFromLines(lines, 40)).toBe('Export options\nInclude preview');
  });

  it('drops symbols at the start of a line and lines of symbols alone', () => {
    const lines = [
      line(['»', 92], ['Sample', 95], ['workspace', 96]),
      line(['|', 55], ['Bereinigen', 76], ['||', 84], ['Übernehmen', 95]),
      line(['[™)', 90]),
      line(['©', 85]),
    ];
    expect(textFromLines(lines, 40)).toBe('Sample workspace\nBereinigen || Übernehmen');
  });

  it('keeps symbols after the first word, such as units', () => {
    const lines = [line(['Speicher', 96], ['100', 95], ['%', 90]), line(['Total', 96], ['12', 95], ['€', 90])];
    expect(textFromLines(lines, 40)).toBe('Speicher 100 %\nTotal 12 €');
  });

  it('drops a line of short fragments read with middling confidence', () => {
    const lines = [line(['ms', 72], ['Mae', 70], ['Gn', 66], ['rr', 68], ['mt', 74], ['be', 71], ['soa', 69], ['vee', 70])];
    expect(textFromLines(lines, 40)).toBe('');
  });

  it('keeps short labels, numbers and sizes read with the same confidence', () => {
    const lines = [
      line(['UPN', 70]),
      line(['36.36', 70], ['TB', 70]),
      line(['12', 70], ['GB', 70]),
      line(['OK', 70]),
      line(['Seite', 70], ['1', 70], ['von', 70], ['2', 70]),
      line(['4.', 70], ['März', 70]),
    ];
    expect(textFromLines(lines, 40)).toBe('UPN\n36.36 TB\n12 GB\nOK\nSeite 1 von 2\n4. März');
  });
});

describe('Windows OCR', () => {
  it('prefers the second language, then English', () => {
    expect(windowsLanguagePrefixes(['eng', 'deu'])).toEqual(['de', 'en']);
    expect(windowsLanguagePrefixes(['eng'])).toEqual(['en']);
  });
  it('puts only the language prefixes into the script', () => {
    expect(windowsOcrScript(['de', 'en'])).toContain("@('de','en')");
  });
  it('encodes the script as PowerShell expects', () => {
    expect(atob(encodedCommand('ab'))).toBe('a\0b\0');
  });
  it('reads answers, including a line of one word', () => {
    expect(parseAnswer('{"lines":[["App-Kennwort","benennen"],"Weiter"]}')).toEqual([
      [{ text: 'App-Kennwort', confidence: 100 }, { text: 'benennen', confidence: 100 }],
      [{ text: 'Weiter', confidence: 100 }],
    ]);
    expect(parseAnswer('{"lines":[]}')).toEqual([]);
  });
  it('turns an error answer into an exception', () => {
    expect(() => parseAnswer('{"error":"bad image"}')).toThrow('Windows OCR: bad image');
  });
});

describe('areaPixels', () => {
  // A 4 × 3 image whose red channel is the pixel's index.
  const image = { width: 4, height: 3, data: Uint8ClampedArray.from({ length: 48 }, (_, i) => (i % 4 === 0 ? i / 4 : 255)) };
  const reds = (pixels: { data: Uint8ClampedArray }) => [...pixels.data].filter((_, i) => i % 4 === 0);

  it('cuts out the area and repeats its edge pixels around it, never what lies beyond', () => {
    const part = areaPixels(image, { x: 1, y: 1, w: 2, h: 1 }, 1)!;
    expect([part.width, part.height]).toEqual([4, 3]);
    expect(reds(part)).toEqual([5, 5, 6, 6, 5, 5, 6, 6, 5, 5, 6, 6]);
  });
  it('clips to the image and returns null outside it', () => {
    expect(areaPixels(image, { x: 3, y: 2, w: 10, h: 10 }, 0)).toEqual({ width: 1, height: 1, data: Uint8ClampedArray.from([11, 255, 255, 255]) });
    expect(areaPixels(image, { x: 10, y: 0, w: 5, h: 5 })).toBeNull();
  });
});
