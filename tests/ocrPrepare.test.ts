import { describe, expect, it } from 'vitest';
import { areaPixels, ocrScale, prepareForOcr, resize, tesseractPrepare, textFromLines, toGray, windowsPrepare } from '../src/ocr/prepare';
import { encodedCommand, parseAnswer, windowsLanguagePrefixes, windowsOcrScript } from '../src/ocr/windowsOcr';

describe('ocrScale', () => {
  it('scales small Screenshots up, at most to the preset', () => {
    expect(ocrScale(1200, 800, tesseractPrepare)).toBe(2);
    expect(ocrScale(300, 200, tesseractPrepare)).toBe(3);
    expect(ocrScale(2000, 809, windowsPrepare)).toBe(2);
  });
  it('leaves large ones alone and shrinks huge ones', () => {
    expect(ocrScale(3000, 1000, tesseractPrepare)).toBe(1);
    expect(ocrScale(8000, 1000, tesseractPrepare)).toBe(0.5);
  });
  it('keeps Windows OCR under its 10,000 pixel limit', () => {
    expect(ocrScale(3999, 100, windowsPrepare) * 3999).toBeLessThanOrEqual(9000);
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
  it('gives the scaled size', () => {
    const prepared = prepareForOcr({ width: 100, height: 50, data: new Uint8ClampedArray(100 * 50 * 4).fill(255) }, windowsPrepare);
    expect([prepared.width, prepared.height]).toEqual([200, 100]);
  });
});

describe('textFromLines', () => {
  it('leaves out uncertain words and empty lines', () => {
    const lines = [[{ text: 'App-Kennwort', confidence: 91 }, { text: 'benennen', confidence: 88 }], [{ text: 'Sior-Ins', confidence: 22 }]];
    expect(textFromLines(lines, 40)).toBe('App-Kennwort benennen');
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
