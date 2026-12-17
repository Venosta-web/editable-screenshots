import { describe, expect, it } from 'vitest';
import {
  clampRect, dragHandle, handleAt, markHandles, placedMark, rectHandles, resizeMark, resizeRect, emptyAnnotations, hitMark,
  markVisible, moveMark, pixelationKey, readAnnotations, readRecord, markBounds,
  serializeAnnotations, shotUnit, stepNumbers, screenshotTextAreas, textAreaKey, framesTextAreaKey, hitTextArea, roundMark,
  type Annotations, type Mark, type StepMark, type TextArea,
} from '../src/marks';
import { defaultLineStyle } from '../src/lineStyle';
import { defaultStepStyle, type StepStyle } from '../src/stepStyle';

const step = (x: number, y: number, style: Partial<StepStyle> = {}): StepMark => ({ type: 'step', x, y, ...defaultStepStyle, ...style });

const image = { width: 1000, height: 800 };

describe('Redaction', () => {
  it('places an opaque black rectangle above overlapping marks and supports a custom fill', () => {
    const mask = placedMark('redact', { x: 0, y: 0, w: 500, h: 300 });
    expect(mask.fill).toBe('#000000');
    const state = emptyAnnotations();
    state.marks.push(mask, step(250, 150));
    expect(hitMark(state.marks, { x: 250, y: 150 }, 1)).toBe(mask);
    mask.fill = '#19Ae32';
    const record = serializeAnnotations(state);
    expect(JSON.parse(record)).toMatchObject({ version: 2 });
    expect(readAnnotations(record, image)).toEqual(state);
  });

  it.each(['#00000000', 'transparent', 'rgba(0,0,0,0.2)', null])('rejects a non-opaque fill (%s)', (fill) => {
    const mark = { type: 'redact', x: 0, y: 1, w: 5, h: 12, fill };
    const state = readAnnotations(JSON.stringify({ marks: [mark] }), image);
    expect(state.marks).toEqual([{ ...mark, fill: '#000000' }]);
  });
});

describe('readAnnotations', () => {
  it('reads the format the Troubleshooting Atlas editor wrote', () => {
    const text = JSON.stringify({
      version: 1,
      crop: { x: 10, y: 20, w: 300, h: 200 },
      marks: [
        { type: 'step', x: 50, y: 60 },
        { type: 'arrow', x1: 1, y1: 2, x2: 3, y2: 4 },
        { type: 'highlight', x: 5, y: 6, w: 7, h: 8 },
        { type: 'pixelate', x: 9, y: 10, w: 11, h: 12 },
      ],
    });
    const state = readAnnotations(text, image);
    expect(state.crop).toEqual({ x: 10, y: 20, w: 300, h: 200 });
    expect(state.marks.map((mark) => mark.type)).toEqual(['step', 'arrow', 'highlight', 'pixelate']);
    const written = JSON.parse(text) as { marks: object[] };
    written.marks[0] = step(50, 60);
    for (const mark of written.marks.slice(1, 3)) Object.assign(mark, defaultLineStyle);
    expect(serializeAnnotations(state)).toBe(`${JSON.stringify(written, null, 2)}\n`);
  });

  it('gives a Step marker saved without a Step style the fallback, and keeps one saved with it', () => {
    const fallback: StepStyle = { size: 'large', fill: '#1971c2', ink: '#ffffff' };
    const state = readAnnotations(JSON.stringify({
      marks: [
        { type: 'step', x: 1, y: 1 },
        { type: 'step', x: 2, y: 2, size: 'small', fill: '#fcc419', ink: '#212529' },
        { type: 'step', x: 3, y: 3, size: 'huge', fill: 'red', ink: '#000000' },
      ],
    }), image, fallback);
    expect(state.marks).toEqual([
      step(1, 1, fallback),
      step(2, 2, { size: 'small', fill: '#fcc419', ink: '#212529' }),
      step(3, 3, { size: 'large', fill: '#1971c2', ink: '#000000' }),
    ]);
    expect(readAnnotations(serializeAnnotations(state), image)).toEqual(state);
  });

  it('uses the legacy shared colour for older highlights and arrows and persists their individual styles', () => {
    const highlight = { type: 'highlight', x: 5, y: 6, w: 70, h: 80 };
    const arrow = { type: 'arrow', x1: 1, y1: 2, x2: 30, y2: 40 };
    const state = readAnnotations(JSON.stringify({
      marks: [highlight, arrow, { ...arrow, size: 'large', colour: '#f0f0f0' }, { ...highlight, size: 'constructor', colour: 'red' }],
    }), image, defaultStepStyle, '#1971c2');
    expect(state.marks).toEqual([
      { ...highlight, size: 'medium', colour: '#1971c2' },
      { ...arrow, size: 'medium', colour: '#1971c2' },
      { ...arrow, size: 'large', colour: '#f0f0f0' },
      { ...highlight, size: 'medium', colour: '#1971c2' },
    ]);
    expect(readAnnotations(serializeAnnotations(state), image, defaultStepStyle, '#212529')).toEqual(state);
  });

  it('returns empty annotations for broken JSON', () => {
    expect(readAnnotations('{', image)).toEqual(emptyAnnotations());
    expect(readAnnotations('null', image)).toEqual(emptyAnnotations());
  });

  it('drops unknown marks, missing fields and extra keys', () => {
    const state = readAnnotations(JSON.stringify({
      marks: [
        { type: 'text', x: 1, y: 1 },
        { type: 'step', x: 1 },
        { type: 'step', x: 'a', y: 2 },
        { type: 'step', x: 3, y: 4, colour: 'red' },
        null,
      ],
    }), image);
    expect(state.marks).toEqual([step(3, 4)]);
  });

  it('clamps the crop to the image and drops an empty one', () => {
    expect(readAnnotations(JSON.stringify({ crop: { x: -10, y: 700, w: 2000, h: 500 } }), image).crop)
      .toEqual({ x: 0, y: 700, w: 1000, h: 100 });
    expect(readAnnotations(JSON.stringify({ crop: { x: 2000, y: 0, w: 10, h: 10 } }), image).crop).toBeNull();
  });
});

describe('stepNumbers', () => {
  it('numbers steps in the order they were placed and closes gaps', () => {
    const marks: Mark[] = [
      step(0, 0),
      { type: 'highlight', x: 0, y: 0, w: 1, h: 1, ...defaultLineStyle },
      step(1, 1),
      step(2, 2),
    ];
    expect([...stepNumbers(marks).values()]).toEqual([1, 2, 3]);
    marks.splice(0, 1);
    expect([...stepNumbers(marks).values()]).toEqual([1, 2]);
  });
});

describe('markVisible', () => {
  const crop = { x: 100, y: 100, w: 100, h: 100 };
  it('shows a step only when its centre is inside the crop', () => {
    expect(markVisible(step(150, 150), crop)).toBe(true);
    expect(markVisible(step(99, 150), crop)).toBe(false);
  });
  it('shows an arrow when its tip is inside the crop', () => {
    expect(markVisible({ type: 'arrow', x1: 0, y1: 0, x2: 150, y2: 150, ...defaultLineStyle }, crop)).toBe(true);
    expect(markVisible({ type: 'arrow', x1: 150, y1: 150, x2: 0, y2: 0, ...defaultLineStyle }, crop)).toBe(false);
  });
  it('shows a rectangle that overlaps the crop', () => {
    expect(markVisible({ type: 'highlight', x: 50, y: 50, w: 60, h: 60, ...defaultLineStyle }, crop)).toBe(true);
    expect(markVisible({ type: 'pixelate', x: 0, y: 0, w: 100, h: 100 }, crop)).toBe(false);
  });
});

describe('hitMark', () => {
  it('prefers a step over the highlight around it', () => {
    const marker: Mark = step(50, 50);
    const highlight: Mark = { type: 'highlight', x: 0, y: 0, w: 100, h: 100, ...defaultLineStyle };
    expect(hitMark([marker, highlight], { x: 52, y: 50 }, 1)).toBe(marker);
  });
  it('picks a highlight at its outline only', () => {
    const highlight: Mark = { type: 'highlight', x: 0, y: 0, w: 100, h: 100, ...defaultLineStyle };
    expect(hitMark([highlight], { x: 2, y: 50 }, 1)).toBe(highlight);
    expect(hitMark([highlight], { x: 50, y: 50 }, 1)).toBeNull();
  });
  it('picks an arrow near its line', () => {
    const arrow: Mark = { type: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, ...defaultLineStyle };
    expect(hitMark([arrow], { x: 50, y: 5 }, 1)).toBe(arrow);
    expect(hitMark([arrow], { x: 50, y: 20 }, 1)).toBeNull();
  });
  it('picks a pixelation anywhere inside it', () => {
    const pixelate: Mark = { type: 'pixelate', x: 0, y: 0, w: 100, h: 100 };
    expect(hitMark([pixelate], { x: 50, y: 50 }, 1)).toBe(pixelate);
  });
});

describe('helpers', () => {
  it('moves both ends of an arrow', () => {
    const arrow: Mark = { type: 'arrow', x1: 0, y1: 0, x2: 10, y2: 10, ...defaultLineStyle };
    moveMark(arrow, 5, -5);
    expect(arrow).toEqual({ type: 'arrow', x1: 5, y1: -5, x2: 15, y2: 5, ...defaultLineStyle });
  });
  it('scales marks only above the reference width', () => {
    expect(shotUnit(320)).toBe(1);
    expect(shotUnit(1280)).toBe(2);
  });
  it('clamps a rectangle to the image', () => {
    expect(clampRect({ x: 900, y: -5, w: 200, h: 20 }, image)).toEqual({ x: 900, y: 0, w: 100, h: 15 });
  });
});

describe('the record beside the marks', () => {
  const fingerprint = 'a'.repeat(64);
  const state: Annotations = { version: 1, crop: null, marks: [{ type: 'pixelate', x: 1, y: 2, w: 3, h: 4 }], textAreas: [] };

  it('round-trips the Fingerprint and burned flag without touching the marks', () => {
    const text = serializeAnnotations(state, { fingerprint, burned: true });
    expect(readRecord(text)).toEqual({ fingerprint, burned: true });
    expect(readAnnotations(text, image)).toEqual(state);
  });

  it('reads JSON written before 0.4 as unfingerprinted and not burned in', () => {
    expect(readRecord(serializeAnnotations(state))).toEqual({ fingerprint: null, burned: false });
    expect(readRecord('{')).toEqual({ fingerprint: null, burned: false });
  });

  it('ignores a malformed Fingerprint', () => {
    expect(readRecord(JSON.stringify({ fingerprint: 'abc', burned: 'yes' }))).toEqual({ fingerprint: null, burned: false });
  });

  it('leaves out what it does not know', () => {
    expect(serializeAnnotations(state, { fingerprint: null, burned: false })).toBe(serializeAnnotations(state));
  });
});

describe('Step marker size', () => {
  it('sets the bounds and the click target', () => {
    expect(markBounds(step(100, 100, { size: 'small' }), 1)).toEqual({ x: 90, y: 90, w: 20, h: 20 });
    expect(markBounds(step(100, 100, { size: 'large' }), 2)).toEqual({ x: 60, y: 60, w: 80, h: 80 });
    expect(hitMark([step(100, 100, { size: 'small' })], { x: 118, y: 100 }, 1)).toBeNull();
    expect(hitMark([step(100, 100, { size: 'large' })], { x: 118, y: 100 }, 1)).not.toBeNull();
  });
});

describe('pixelationKey', () => {
  const a: Mark = { type: 'pixelate', x: 1, y: 2, w: 3, h: 4 };
  const b: Mark = { type: 'pixelate', x: 5, y: 6, w: 7, h: 8 };
  const marker: Mark = step(9, 9);

  it('ignores order and other marks', () => {
    const one: Annotations = { version: 1, crop: null, marks: [a, marker, b], textAreas: [] };
    const two: Annotations = { version: 1, crop: { x: 0, y: 0, w: 10, h: 10 }, marks: [b, a], textAreas: [] };
    expect(pixelationKey(one)).toBe(pixelationKey(two));
  });

  it('changes when a pixelation moves', () => {
    const moved: Mark = { ...a, x: 2 };
    expect(pixelationKey({ version: 1, crop: null, marks: [a], textAreas: [] })).not.toBe(pixelationKey({ version: 1, crop: null, marks: [moved], textAreas: [] }));
  });
});

describe('handles', () => {
  const rect = { x: 100, y: 100, w: 200, h: 100 };

  it('finds the nearest handle within reach', () => {
    expect(handleAt(rectHandles(rect), { x: 303, y: 198 }, 8)).toBe('se');
    expect(handleAt(rectHandles(rect), { x: 200, y: 96 }, 8)).toBe('n');
    expect(handleAt(rectHandles(rect), { x: 200, y: 150 }, 8)).toBeNull();
  });

  it('moves only the edges a handle stands for', () => {
    expect(resizeRect(rect, 'e', { x: 400, y: 999 }, 10)).toEqual({ x: 100, y: 100, w: 300, h: 100 });
    expect(resizeRect(rect, 'nw', { x: 50, y: 80 }, 10)).toEqual({ x: 50, y: 80, w: 250, h: 120 });
  });

  it('stops an edge short of the opposite one instead of flipping', () => {
    expect(resizeRect(rect, 'w', { x: 900, y: 0 }, 10)).toEqual({ x: 290, y: 100, w: 10, h: 100 });
  });

  it('drags the ends of an arrow and has none for a step marker', () => {
    const arrow = { type: 'arrow' as const, x1: 0, y1: 0, x2: 10, y2: 10, ...defaultLineStyle };
    dragHandle(arrow, 'end', { x: 50, y: 60 }, 10);
    expect(arrow).toEqual({ type: 'arrow', x1: 0, y1: 0, x2: 50, y2: 60, ...defaultLineStyle });
    expect(markHandles(step(1, 1))).toEqual([]);
  });
});

describe('marking from the keyboard', () => {
  const view = { x: 100, y: 50, w: 1000, h: 500 };

  it('places a mark in the middle of what is visible', () => {
    expect(placedMark('step', view)).toEqual(step(600, 300));
    expect(placedMark('step', view, { size: 'large', fill: '#1971c2', ink: '#ffffff' })).toEqual(step(600, 300, { size: 'large', fill: '#1971c2' }));
    expect(placedMark('highlight', view)).toEqual({ type: 'highlight', x: 500, y: 270, w: 200, h: 60, ...defaultLineStyle });
    expect(placedMark('arrow', view)).toMatchObject({ type: 'arrow', x2: 600, y2: 300, ...defaultLineStyle });
  });

  it('resizes a rectangle by its corner but never below the minimum', () => {
    const mark = { type: 'pixelate' as const, x: 10, y: 10, w: 40, h: 40 };
    resizeMark(mark, 5, -100, 12);
    expect(mark).toEqual({ type: 'pixelate', x: 10, y: 10, w: 45, h: 12 });
  });

  it('moves only the tip of an arrow and leaves a step marker as it is', () => {
    const arrow = { type: 'arrow' as const, x1: 0, y1: 0, x2: 10, y2: 10, ...defaultLineStyle };
    resizeMark(arrow, 3, 4, 12);
    expect(arrow).toEqual({ type: 'arrow', x1: 0, y1: 0, x2: 13, y2: 14, ...defaultLineStyle });
    const marker = step(5, 5);
    resizeMark(marker, 3, 4, 12);
    expect(marker).toEqual(step(5, 5));
  });
});

describe('Text areas', () => {
  const area = (x: number, y: number, w: number, h: number): TextArea => ({ type: 'text', x, y, w, h });

  it('are kept in the marks JSON as plain rectangles and read back', () => {
    const state: Annotations = { version: 1, crop: null, marks: [], textAreas: [area(10, 20, 300, 40)] };
    const text = serializeAnnotations(state, { fingerprint: null, burned: false });
    expect(JSON.parse(text)).toEqual({ version: 1, crop: null, marks: [], textAreas: [{ x: 10, y: 20, w: 300, h: 40 }] });
    expect(readAnnotations(text, image)).toEqual(state);
  });

  it('leave a file without them as plugin versions before them wrote it', () => {
    expect(serializeAnnotations(emptyAnnotations())).not.toContain('textAreas');
  });

  it('are clamped to the image, and dropped when broken or outside it', () => {
    const text = JSON.stringify({ version: 1, crop: null, marks: [], textAreas: [
      { x: 900, y: -10, w: 300, h: 40 }, { x: 'a', y: 0, w: 1, h: 1 }, { x: 2000, y: 0, w: 10, h: 10 }, null,
    ] });
    expect(readAnnotations(text, image).textAreas).toEqual([area(900, 0, 100, 30)]);
  });

  it('are null in the Screenshot when there are none, so it is read whole', () => {
    expect(screenshotTextAreas(emptyAnnotations())).toBeNull();
    expect(textAreaKey(null)).toBe('');
  });

  it('follow the crop: moved with it, clipped to it, top to bottom', () => {
    const state: Annotations = {
      version: 1, crop: { x: 100, y: 100, w: 400, h: 300 }, marks: [],
      textAreas: [area(150, 300, 100, 50), area(50, 120, 100, 30), area(600, 600, 10, 10)],
    };
    const areas = screenshotTextAreas(state);
    expect(areas).toEqual([{ x: 0, y: 20, w: 50, h: 30 }, { x: 50, y: 200, w: 100, h: 50 }]);
    expect(textAreaKey(areas)).toBe('0,20,50,30;50,200,100,50');
  });

  it('read nothing when every one lies outside the crop', () => {
    const state: Annotations = { version: 1, crop: { x: 0, y: 0, w: 50, h: 50 }, marks: [], textAreas: [area(100, 100, 20, 20)] };
    expect(screenshotTextAreas(state)).toEqual([]);
    expect(textAreaKey([])).toBe('none');
  });

  it('are picked at their outline, so marks inside stay clickable', () => {
    const areas = [area(100, 100, 200, 100)];
    expect(hitTextArea(areas, { x: 101, y: 150 }, 1)).toBe(areas[0]);
    expect(hitTextArea(areas, { x: 200, y: 150 }, 1)).toBeNull();
  });

  it('move, resize and round like a rectangle', () => {
    const one = area(10, 10, 50, 20);
    moveMark(one, 5.4, -2.6);
    resizeMark(one, 10, 10, 4);
    roundMark(one);
    expect(one).toEqual(area(15, 7, 60, 30));
    expect(placedMark('text', { x: 0, y: 0, w: 1000, h: 500 }).type).toBe('text');
  });
});

describe('framesTextAreaKey', () => {
  const area = { x: 1, y: 2, w: 3, h: 4 };
  it('keeps the plain form for one Frame, and for Frames that are all read whole', () => {
    expect(framesTextAreaKey([])).toBe('');
    expect(framesTextAreaKey([[area]])).toBe(textAreaKey([area]));
    expect(framesTextAreaKey([null, null])).toBe('');
  });
  it('gives each Frame of a Screenshot sequence its own part', () => {
    expect(framesTextAreaKey([[area], null, []])).toBe('1,2,3,4/all/none');
  });
});
