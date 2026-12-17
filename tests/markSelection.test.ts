import { describe, expect, it } from 'vitest';
import { duplicateSelection, moveSelection } from '../src/markSelection';
import { emptyAnnotations, stepNumbers, type Item, type Mark } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';

describe('Moving and duplicating a selection', () => {
  const view = { x: 20, y: 30, w: 320, h: 240 };

  it('uses the space available to the whole selection and rounds only the displacement', () => {
    const arrow: Mark = { type: 'arrow', x1: 335.5, y1: 100.5, x2: 210, y2: 168, size: 'large', colour: '#123456' };
    const pixelation: Mark = { type: 'pixelate', x: 42, y: 32, w: 80.5, h: 33 };
    const selection = [arrow, pixelation];
    expect(moveSelection(selection, view, 14.6, -8.1)).toEqual({ x: 4, y: -2 });
    expect(arrow).toMatchObject({ x1: 339.5, y1: 98.5, x2: 214, y2: 166 });
    expect(pixelation).toMatchObject({ x: 46, y: 30, w: 80.5, h: 33 });
    expect(moveSelection(selection, view, -3.8, 2.2)).toEqual({ x: -4, y: 2 });
    expect(arrow).toMatchObject({ x1: 335.5, y1: 100.5, x2: 210, y2: 168 });
  });

  it('does not pull a partially cropped mark in or push it further out when moving along an edge', () => {
    const selection: Item[] = [
      { type: 'redact', x: 14, y: 68, w: 48, h: 20, fill: '#ffffff' },
      { type: 'step', x: 100, y: 245, ...defaultStepStyle, size: 'large' },
    ];
    moveSelection(selection, view, -10, 30);
    expect(selection[0]).toMatchObject({ x: 14, y: 73 });
    expect(selection[1]).toMatchObject({ x: 100, y: 250 });
    moveSelection(selection, view, 2, 0);
    expect(selection[0]).toMatchObject({ x: 16, y: 73 });
    expect(selection[1]).toMatchObject({ x: 102, y: 250 });
  });

  it('duplicates in source order, reverses the offset at an edge and numbers copied steps after the originals', () => {
    const state = emptyAnnotations();
    const first: Mark = { type: 'step', x: 90, y: 108, ...defaultStepStyle };
    const last: Mark = { type: 'step', x: 320, y: 225, ...defaultStepStyle, fill: '#2f9e44' };
    const area: Item = { type: 'text', x: 102, y: 64, w: 92, h: 80 };
    state.marks.push(first, last);
    state.textAreas.push(area);
    const copies = duplicateSelection(state, [area, last, first], view);
    expect(copies).toEqual([{ ...first, x: 74, y: 124 }, { ...last, x: 304, y: 241 }, { ...area, x: 86, y: 80 }]);
    expect(state.marks).toEqual([first, last, copies[0], copies[1]]);
    expect(state.textAreas).toEqual([area, copies[2]]);
    expect([...stepNumbers(state.marks, 4).values()]).toEqual([4, 5, 6, 7]);
    moveSelection(copies, view, 5, -4);
    expect([first.x, last.x, area.x]).toEqual([90, 320, 102]);
  });

  it('keeps independent copies in place if the selection already spans the crop', () => {
    const state = emptyAnnotations();
    state.marks.push({ type: 'pixelate', ...view }, { type: 'redact', x: 64, y: 80, w: 72, h: 36, fill: '#000000' });
    const originals = state.marks.slice();
    const copies = duplicateSelection(state, originals, view);
    expect(copies).toEqual(originals);
    expect(copies[0]).not.toBe(originals[0]);
    expect(copies[1]).not.toBe(originals[1]);
  });
});
