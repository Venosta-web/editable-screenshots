import { describe, expect, it, vi } from 'vitest';
import { MarkClipboard } from '../src/markClipboard';
import { clippedItems, fitSelection } from '../src/markSelection';
import { emptyAnnotations, moveMark, type ArrowMark, type Item, type RedactionMark, type StepMark } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';

const view = { x: 10, y: 30, w: 240, h: 120 };
const arrow: ArrowMark = { type: 'arrow', x1: 110, y1: 90, x2: 40, y2: 52, size: 'large', colour: '#137c98' };
const mask: RedactionMark = { type: 'redact', x: 50, y: 60, w: 30, h: 12, fill: '#abcdef' };

function data() {
  const contents = new Map<string, string>();
  return {
    contents,
    setData: (type: string, value: string) => { contents.set(type, value); },
    getData: (type: string) => contents.get(type) ?? '',
  };
}

describe('Mark clipboard', () => {
  it('stores only an opaque reference and rejects ordinary text, unknown, stale and other vault references', () => {
    const clipboard = new MarkClipboard();
    const state = { ...emptyAnnotations(), marks: [arrow, mask] };
    const original = data();
    expect(clipboard.available).toBe(false);
    clipboard.copy(state, [mask], original);
    expect(clipboard.matches(original)).toBe(true);
    expect(new MarkClipboard().matches(original)).toBe(false);
    expect([...original.contents.values()]).toEqual([expect.stringMatching(/^[0-9-]+$/)]);
    const other = data();
    other.setData('text/plain', JSON.stringify(state));
    expect(clipboard.matches(other)).toBe(false);
    other.setData([...original.contents.keys()][0]!, JSON.stringify(state));
    expect(clipboard.matches(other)).toBe(false);
    clipboard.copy(state, [arrow], other);
    expect(clipboard.matches(original)).toBe(false);
    expect(clipboard.matches(other)).toBe(true);
    expect(clipboard.matches(null)).toBe(false);
  });

  it('recognises a menu copy inside browser HTML and keeps the previous copy when a clipboard write fails', async () => {
    const clipboard = new MarkClipboard();
    const state = { ...emptyAnnotations(), marks: [arrow, mask] };
    const event = data();
    vi.stubGlobal('ClipboardItem', class {
      constructor(private readonly types: Record<string, Blob>) {}
      getType(type: string) { return Promise.resolve(this.types[type]); }
    });
    try {
      await clipboard.copyFromMenu(state, [mask], {
        write: async ([item]) => {
          const html = await (await item!.getType('text/html')).text();
          expect(html).toMatch(/^<span data-editable-screenshots="[0-9-]+"><\/span>$/);
          event.setData('text/html', `<html><body>${html}</body></html>`);
        },
      });
      expect(clipboard.matches(event)).toBe(true);
      await expect(clipboard.copyFromMenu(state, [arrow], { write: () => Promise.reject(new Error('Denied')) })).rejects.toThrow('Denied');
      expect(clipboard.matches(event)).toBe(true);
      expect(clipboard.read(null)).toEqual([mask]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('copies in source order relative to the visible crop, independent of later edits and repeated pastes', () => {
    const clipboard = new MarkClipboard();
    const area = { type: 'text', x: 23, y: 46, w: 31, h: 32 } as const;
    const state = { ...emptyAnnotations(), crop: view, marks: [arrow, { ...mask }, mask], textAreas: [area] };
    const source = structuredClone(state);
    clipboard.copy(state, [area, mask, arrow], data());
    const pasted = clipboard.read({ ...view, x: 24, y: 2 });
    expect(pasted).toEqual([
      { ...arrow, x1: 124, y1: 62, x2: 54, y2: 24 }, { ...mask, x: 64, y: 32 }, { ...area, x: 37, y: 18 },
    ]);
    moveMark(pasted[0]!, 200, 300);
    expect(state).toEqual(source);
    state.marks = [];
    expect(clipboard.read(null)[0]).toEqual({ ...arrow, x1: 100, y1: 60, x2: 30, y2: 22 });
  });
});

describe('Pasting onto a smaller image', () => {
  it('reports both clipped and hidden items, then fits with one shared translation when there is room', () => {
    const items: Item[] = [
      { ...mask, x: 240 }, { ...mask, x: 300 }, { ...arrow, x1: 302, x2: 220 },
      { type: 'step', x: 245, y: 60, ...defaultStepStyle },
    ];
    expect(Object.fromEntries(clippedItems(items, view))).toEqual({ redact: 2, arrow: 1, step: 1 });
    fitSelection(items, view);
    expect(clippedItems(items, view).size).toBe(0);
    expect(items).toEqual([
      { ...mask, x: 160 }, { ...mask, x: 220 }, { ...arrow, x1: 222, x2: 140 },
      { type: 'step', x: 165, y: 60, ...defaultStepStyle },
    ]);
  });

  it('fits a group too wide for the crop without losing a thin mask or changing styles', () => {
    const step: StepMark = { type: 'step', ...defaultStepStyle, x: 100, y: 100 };
    const redaction = { ...mask, x: 290, y: 80, w: 1 };
    const items: Item[] = [
      step,
      { ...arrow, x1: 100, y1: 100, x2: 500, y2: 100 },
      redaction,
      { type: 'pixelate', x: 220, y: 70, w: 40, h: 30 },
      { type: 'text', x: 160, y: 60, w: 30, h: 30 },
    ];
    fitSelection(items, view);
    expect(clippedItems(items, view).size).toBe(0);
    expect(step).toMatchObject(defaultStepStyle);
    expect(items[1]).toMatchObject({ size: 'large', colour: '#137c98', x1: step.x, y1: step.y });
    expect(redaction).toMatchObject({ fill: mask.fill });
    expect(redaction.w).toBeGreaterThanOrEqual(1);
  });
});
