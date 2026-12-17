import { describe, expect, it } from 'vitest';
import { componentsOf, layoutOf, readPresets } from '../src/annotationPresets';
import { EditSession } from '../src/editSession';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations, hitMark, markVisible } from '../src/marks';
import { supportsEditingFormat } from '../src/sequence';
import type { Spotlight } from '../src/spotlight';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { fakeImage, FakeRenderer } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';

const first: Spotlight = { type: 'spotlight', x: 50, y: 35, w: 150, h: 60, intensity: 64 };
const second: Spotlight = { ...first, x: 140, y: 65, w: 120, h: 95 };
const size = { width: 480, height: 360 };

function setup() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const open = async (path: string) => new EditSession(await store.load(path), (shot) => store.copyOf(shot));
  return { storage, store, open };
}

describe('Spotlight', () => {
  it('selects the most recent overlapping area but gives foreground annotations priority', () => {
    const point = { x: 160, y: 80 };
    const step = { type: 'step' as const, ...point, ...defaultStepStyle };
    expect(hitMark([first, second], point, 1)).toBe(second);
    expect(hitMark([first, second], { x: 95, y: 70 }, 1)).toBe(first);
    expect(hitMark([step, first, second], point, 1)).toBe(step);
  });

  it('keeps hidden areas editable across Crop changes and restores the Original after removal', async () => {
    const { storage, store, open } = setup();
    const path = 'guide.png', original = fakeImage('settings', size.width, size.height);
    storage.put(path, original);
    const session = await open(path);
    const crop = { x: 40, y: 20, w: 400, h: 300 };
    session.paste([{ ...first }, { ...second }], crop);
    await store.save(path, session.edited());
    session.dispose();
    expect(storage.bytes('_originals/guide.png')).toEqual(original);
    expect(JSON.parse(storage.text('_originals/guide.json'))).toMatchObject({ version: 7, crop, marks: [first, second] });

    const reopened = await open(path);
    const smaller = { x: 300, y: 50, w: 100, h: 150 };
    reopened.frame.state.crop = smaller;
    expect(reopened.frame.state.marks.some((mark) => markVisible(mark, smaller))).toBe(false);
    await store.save(path, reopened.edited());
    reopened.dispose();
    const hidden = await open(path);
    expect(hidden.frame.state).toMatchObject({ crop: smaller, marks: [first, second] });
    hidden.frame.state.crop = null;
    hidden.frame.state.marks = [];
    await store.save(path, hidden.edited());
    hidden.dispose();
    expect(storage.bytes(path)).toEqual(original);
    expect(storage.files.has('_originals/guide.json')).toBe(false);
  });

  it('lets each Frame save and reopen with its own dimming level', async () => {
    const { storage, store, open } = setup();
    const path = 'setup.webp';
    storage.put(path, fakeImage('first', 480, 360));
    const session = await open(path);
    session.paste([{ ...first }]);
    session.insertFrames([await store.frameFromBytes(fakeImage('second', 480, 360).buffer, 'image/png')]);
    session.paste([{ ...second, intensity: 25 }]);
    await store.save(path, session.edited());
    session.dispose();
    expect(JSON.parse(storage.text('_originals/setup.frames/sequence.json'))).toMatchObject({ version: 7 });
    const reopened = await open(path);
    expect(reopened.frames.map(({ state }) => state.marks)).toEqual([[first], [{ ...second, intensity: 25 }]]);
    reopened.dispose();
  });

  it('scales presets and keeps the existing dimming level when appending more areas', async () => {
    const { storage, open } = setup();
    storage.put('larger.png', fakeImage('scaled', 960, 720));
    const session = await open('larger.png');
    const source = { ...emptyAnnotations(), marks: [first, second] };
    expect(componentsOf(source).get('spotlight')).toBe(2);
    const layout = layoutOf(source, size, ['spotlight']);
    const [preset] = readPresets([{ name: 'Controls', ...layout }]);
    const scaled = [first, second].map(({ x, y, w, h, ...style }) => ({ ...style, x: 2 * x, y: 2 * y, w: 2 * w, h: 2 * h }));
    expect(session.applyLayout(preset!)).toEqual(scaled);
    const extra = layoutOf({ ...source, marks: [{ ...first, intensity: 15 }] }, size, ['spotlight']);
    expect(session.applyLayout(extra)).toEqual([scaled[0]]);
    expect(extra.state.marks[0]).toMatchObject({ intensity: 15 });
    session.undo();
    expect(session.frame.state.marks).toEqual(scaled);
    session.undo();
    expect(session.dirty).toBe(false);
    session.dispose();
  });

  it('protects the entire still, sequence or preset if an area is invalid or disagrees with the others', () => {
    for (const invalid of [
      { w: 0 }, { h: -1 }, { x: null }, { margin: true }, { intensity: 0 }, { intensity: 100 },
      { intensity: 30.5 }, { intensity: undefined }, { intensity: 63 },
    ]) {
      const state = { ...emptyAnnotations(), marks: [first, { ...second, ...invalid }] };
      expect(supportsEditingFormat(JSON.stringify({ ...state, version: 7 }))).toBe(false);
      expect(supportsEditingFormat(JSON.stringify({ version: 7, frames: [emptyAnnotations(), state] }))).toBe(false);
      expect(readPresets([{ name: 'Invalid', ...size, state }])).toEqual([]);
    }
  });
});
