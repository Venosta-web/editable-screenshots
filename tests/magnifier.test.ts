import { describe, expect, it } from 'vitest';
import { layoutOf, readPresets } from '../src/annotationPresets';
import { magnifierBox, newMagnifier, visibleSource, type Magnifier } from '../src/magnifier';
import { placeInMargin, withMargins } from '../src/margins';
import { MarkClipboard } from '../src/markClipboard';
import { clippedItems, duplicateSelection, fitSelection, moveSelection } from '../src/markSelection';
import {
  dragHandle, emptyAnnotations, hitMark, markHandles, markVisible, readAnnotations, resizeMark,
  roundMark, serializeAnnotations,
} from '../src/marks';
import { transferAnnotations } from '../src/replacement';
import { supportsEditingFormat } from '../src/sequence';
import { defaultStepStyle } from '../src/stepStyle';

const crop = { x: 30, y: 20, w: 400, h: 240 };
const margins = { left: 180, top: 0, bottom: 0, right: 0, fill: null };
const view = withMargins(crop, margins);
const source = { x: 80, y: 60, w: 64, h: 32 };
const size = { width: 480, height: 300 };
const mark: Magnifier = {
  type: 'magnifier', source, zoom: 2, x: -124, y: 44, colour: '#1764a5', line: true, margin: true,
};
const state = { ...emptyAnnotations(), crop, margins, marks: [mark] };

describe('Magnifier', () => {
  it('prefers a margin, otherwise places the enlarged detail beside its source', () => {
    const placed = newMagnifier(source, crop, view, mark.colour);
    placeInMargin(placed, crop);
    expect(placed).toEqual(mark);
    expect(magnifierBox(placed)).toEqual({ x: -124, y: 44, w: 128, h: 64 });
    expect(hitMark([placed], { x: -20, y: 50 }, 1)).toBe(placed);
    expect(markVisible(placed, crop, margins)).toBe(true);
    expect(markVisible(placed, crop)).toBe(false);
    const beside = newMagnifier(source, crop, crop, mark.colour);
    expect(beside.x).toBeGreaterThan(source.x + source.w);
    expect(clippedItems([beside], crop).size).toBe(0);
    const below = newMagnifier(source, crop, { ...crop, h: crop.h + 100 }, mark.colour);
    expect(below.y).toBeGreaterThan(crop.y + crop.h);
  });

  it('samples only whole pixels inside the Crop without changing the saved source', () => {
    expect(visibleSource(source, { ...crop, x: 95.1, y: 69.2 })).toEqual({ x: 96, y: 70, w: 48, h: 22 });
    expect(visibleSource(source, { ...crop, x: 144 })).toBeNull();
    expect(visibleSource(source, crop)).toEqual(source);
    const shifted = { ...crop, x: 100 }, wide = { ...margins, left: 300 };
    const item = structuredClone(mark);
    expect(clippedItems([item], shifted, wide).get('magnifier')).toBe(1);
    fitSelection([item], withMargins(shifted, wide), 1, shifted);
    expect(clippedItems([item], shifted, wide).size).toBe(0);
    expect(item.x).toBe(mark.x);
  });

  it('moves and resizes the source independently of the inset and carries both with a group', () => {
    const item = structuredClone(mark);
    expect(markHandles(item)).toContainEqual({ handle: 'start', x: 112, y: 76 });
    moveSelection([item], view, 12, 8);
    expect(item).toEqual({ ...mark, x: -112, y: 52 });
    dragHandle(item, 'start', { x: 125, y: 85 }, 4);
    resizeMark(item, 2, -1, 4);
    dragHandle(item, 'se', { x: 145.4, y: 93.6 }, 4);
    roundMark(item);
    expect(item.source).toEqual({ x: 95, y: 68, w: 50, h: 26 });
    expect(magnifierBox(item)).toEqual({ x: -112, y: 52, w: 100, h: 52 });
    const step = { type: 'step' as const, x: 50, y: 70, ...defaultStepStyle };
    moveSelection([step, item], view, 10, 5);
    expect(item).toMatchObject({ x: -102, y: 57, source: { x: 105, y: 73 } });
  });

  it('duplicates, copies and fits independent source rectangles with their zoom and style', () => {
    const copy = structuredClone(state);
    const [duplicate] = duplicateSelection(copy, copy.marks, view);
    expect(duplicate).toEqual({ ...mark, x: -108, y: 60, source: { ...source, x: 96, y: 76 } });
    expect(copy.marks[0]).toEqual(mark);
    const clipboard = new MarkClipboard();
    clipboard.copy(state, [mark], { setData() {} });
    const items = clipboard.read(null);
    expect(items).toEqual([{ ...mark, x: -154, y: 24, source: { ...source, x: 50, y: 40 } }]);
    const small = { x: 0, y: 0, w: 138, h: 90 };
    fitSelection(items, small);
    expect(clippedItems(items, small).size).toBe(0);
    expect(items[0]).toMatchObject({ zoom: 2, colour: mark.colour, line: true });
    expect(clipboard.read(crop)).toEqual([mark]);
  });

  it('scales both positions and the source rectangle when reusing a preset or replacing an image', () => {
    const layout = layoutOf(state, size, ['magnifier', 'margins', 'crop']);
    const [preset] = readPresets([{ name: 'Detail', ...layout }]);
    const result = transferAnnotations(preset!.state, preset!, { width: 960, height: 600 });
    expect(result.missing).toBe(false);
    expect(result.state.marks).toEqual([{ ...mark, x: -248, y: 88, source: { x: 160, y: 120, w: 128, h: 64 } }]);
    expect(result.state.margins?.left).toBe(360);
    expect(transferAnnotations(state, size, size, { x: -150, y: 0, w: 480, h: 300 }).missing).toBe(true);
    expect(preset!.state.marks).toEqual([mark]);
  });

  it('requires format 6 only for Magnifiers and rejects an invalid source or style as a unit', () => {
    const text = serializeAnnotations(state);
    expect(JSON.parse(text)).toMatchObject({ version: 6, marks: [mark] });
    expect(supportsEditingFormat(text)).toBe(true);
    expect(readAnnotations(text, size)).toEqual(state);
    expect(JSON.parse(serializeAnnotations({ ...state, marks: [] }))).toMatchObject({ version: 4 });
    for (const change of [{ zoom: 0 }, { source: null }, { source: { ...source, h: 0 } }, { x: 1.5 },
      { colour: '#ff00ff00' }, { line: 1 }, { margin: 'true' }]) {
      const damaged = { ...state, marks: [mark, { ...mark, ...change }] };
      expect(supportsEditingFormat(JSON.stringify({ ...damaged, version: 6 }))).toBe(false);
      expect(supportsEditingFormat(JSON.stringify({ version: 6, frames: [{}, damaged] }))).toBe(false);
      expect(readPresets([{ name: 'Broken', ...size, state: damaged }])).toEqual([]);
    }
  });
});
