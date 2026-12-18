import { describe, expect, it } from 'vitest';
import { componentsOf, layoutOf, readPresets } from '../src/annotationPresets';
import { emptyAnnotations, type Annotations, type Mark, type MarkType } from '../src/marks';

// Adding a mark type must add its complete saved style and geometry to this round trip.
const examples = {
  step: { type: 'step', x: 85, y: 30, size: 'large', ink: '#010203', fill: '#abcdef' },
  arrow: { type: 'arrow', x1: 40, y1: 80, x2: 90, y2: 20, size: 'small', colour: '#fafafa' },
  highlight: { type: 'highlight', x: 15, y: 10, w: 60, h: 40, size: 'medium', colour: '#112233' },
  redact: { type: 'redact', x: 32, y: 40, w: 1, h: 5, fill: '#123456' },
  pixelate: { type: 'pixelate', x: 26, y: 36, w: 22, h: 17 },
  spotlight: { type: 'spotlight', x: 8, y: 12, w: 100, h: 55, intensity: 65 },
  label: { type: 'label', x: 20, y: 25, w: 60, h: 36, text: 'Größe\nändern', style: 'warning',
    background: true, monospace: false, target: { x: 92, y: 52 } },
  magnifier: { type: 'magnifier', x: 60, y: 15, source: { x: 10, y: 12, w: 18, h: 12 },
    zoom: 2.5, colour: '#1e88e5', line: true },
} satisfies { [K in MarkType]: Extract<Mark, { type: K }> };

const image = { width: 140, height: 100, path: 'private.png', close() {} };
const state: Annotations = {
  version: 2, crop: { x: 5, y: 6, w: 112, h: 78 },
  marks: [...Object.values(examples), { ...examples.step, x: 25 }],
  textAreas: [{ type: 'text', x: 55, y: 45, w: 32, h: 25 }],
};

describe('Annotation presets', () => {
  it('round trips every mark type, style, original order, crop and text area without the source image', () => {
    const components = componentsOf(state);
    expect(components.get('step')).toBe(2);
    const layout = layoutOf(state, image, [...components.keys()]);
    const preset = { name: 'Wizard', width: 140, height: 100, state };
    expect(readPresets(JSON.parse(JSON.stringify([{ name: 'Wizard', ...layout }])))).toEqual([preset]);
    layout.state.marks.reverse();
    layout.state.crop!.x = 0;
    layout.state.textAreas[0]!.x = 0;
    expect(state.marks[0]).toEqual(examples.step);
    expect(state.crop!.x).toBe(5);
    expect(state.textAreas[0]!.x).toBe(55);
  });

  it('keeps only checked types and uses the editing version required by the subset', () => {
    expect(layoutOf(state, image, ['text', 'step']).state).toEqual({
      ...emptyAnnotations(), marks: [examples.step, state.marks.at(-1)], textAreas: state.textAreas,
    });
    expect(layoutOf(state, image, ['redact']).state).toEqual({
      ...emptyAnnotations(), version: 2, marks: [examples.redact],
    });
  });

  it('rejects damaged or unsupported layouts as a unit and strips unrelated settings', () => {
    const layout = { width: 140, height: 100, state };
    const invalid = [
      null, { ...layout, width: 0 }, { ...layout, height: Infinity }, { ...layout, state: null },
      ...[{}, emptyAnnotations(), { ...state, version: 3 }, { ...state, crop: {} }, { ...state, textAreas: [null] },
        { ...state, marks: [examples.step, { type: 'future' }] },
        { ...state, marks: [examples.step, { type: 'redact' }] },
        { ...state, marks: [examples.step, { ...examples.redact, h: 0 }] },
      ].map((invalidState) => ({ ...layout, state: invalidState })),
    ];
    expect(readPresets(undefined)).toEqual([]);
    expect(readPresets([
      null, ...invalid.map((entry) => ({ name: 'Broken', ...entry })),
      { ...layout, name: '   ' }, { name: '  Test  ', ...layout, confirmed: true, path: image.path },
      { ...layout, name: 'test' },
    ])).toEqual([{ name: 'Test', ...layout }]);
  });
});
