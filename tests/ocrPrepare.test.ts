import { describe, expect, it } from 'vitest';
import { areaPixels, fullestReading, ocrScale, prepareForOcr, resize, tesseractPrepare, textFromLines, toGray, windowsPrepare } from '../src/ocr/prepare';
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

describe('fullestReading', () => {
  const line = (...words: [string, number][]) => words.map(([text, confidence]) => ({ text, confidence }));

  it('keeps the reading that finds more text, such as white text on coloured banners', () => {
    const sparse = [line(['Your', 96], ['trial', 95], ['ends', 96])];
    const automatic = [line(['Your', 96], ['trial', 95], ['ends', 96]), line(['Retry', 96], ['deployment', 96])];
    expect(fullestReading([sparse, automatic], 40)).toBe(automatic);
  });

  it('counts only the text left after uncertain words and noise lines are left out', () => {
    const sparse = [line(['Backup', 96], ['completed', 96])];
    const automatic = [line(['Backup', 96]), line(['ms', 72], ['Mae', 70], ['Gn', 66], ['rr', 68], ['mt', 74], ['be', 71]), line(['Sior-Insert', 22])];
    expect(fullestReading([sparse, automatic], 40)).toBe(sparse);
  });

  it('keeps the first reading when both find as much text', () => {
    const sparse = [line(['Resource', 96]), line(['inventory', 96])];
    const automatic = [line(['Resource', 96], ['inventory', 96])];
    expect(fullestReading([sparse, automatic], 40)).toBe(sparse);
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
