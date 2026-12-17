import { describe, expect, it } from 'vitest';
import { EditSession } from '../src/editSession';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations, stepNumbers, type Mark, type StepMark } from '../src/marks';
import { insertionNumber } from '../src/stepOrder';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { demuxFrames } from '../src/webp';
import { fakeImage, FakeRenderer, readFake } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';

const step = (x: number): StepMark => ({ type: 'step', x, y: 30, ...defaultStepStyle });

async function setup() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const path = 'setup.webp';
  const open = async () => new EditSession(await store.load(path), (shot) => store.copyOf(shot));
  storage.put(path, fakeImage('setup', 640, 480));
  const session = await open();
  const a = { ...step(50), fill: '#123456', ink: '#ffeedd', size: 'large' as const };
  const hidden = step(540);
  const b = { ...step(150), fill: '#443322', ink: '#fefefe', size: 'small' as const };
  const c = step(350);
  const arrow: Mark = { type: 'arrow', x1: 20, x2: 90, y1: 20, y2: 90, ...defaultLineStyle };
  const marks = [a, arrow, hidden, b, c];
  const state = { ...emptyAnnotations(), crop: { x: 0, y: 0, w: 400, h: 400 }, marks };
  const shot = session.frame.shot;
  await store.save(path, { startingNumber: 4, interval: 1000, frames: [{ shot, state }] });
  session.dispose();
  const loaded = await open();
  const steps = loaded.frame.state.marks.filter((mark) => mark.type === 'step');
  return { storage, store, path, open, session: loaded, state, a: steps[0]!, hidden: steps[1]!, b: steps[2]!, c: steps[3]! };
}

describe('Ordering Step markers', () => {
  it('moves a marker in either direction, keeping each style and the slots of hidden steps and other marks', async () => {
    const { session, state, a, hidden, b, c, store, path, open } = await setup();
    const arrow = session.frame.state.marks[1]!;
    expect(session.orderSteps({ move: a, to: c })).toBe(true);
    expect(session.frame.state.marks).toEqual([b, arrow, hidden, c, a]);
    expect(session.frame.state.marks[4]).toBe(a);
    expect(session.frame.state.marks[1]).toBe(arrow);
    expect(stepNumbers(session.frame.state.marks, session.firstStep()).get(hidden)).toBe(5);
    expect(session.orderSteps({ move: a, to: b })).toBe(true);
    expect(session.frame.state).toEqual(state);
    expect(session.dirty).toBe(false);
    session.undo();
    expect(session.frame.state.marks).toEqual([b, arrow, hidden, c, a]);
    session.undo();
    expect(session.frame.state).toEqual(state);
    session.redo();
    await store.save(path, session.edited());
    session.dispose();
    const reopened = await open();
    expect(reopened.frame.state).toEqual({ ...state, marks: [b, arrow, hidden, c, a] });
    expect(reopened.firstStep()).toBe(4);
    expect(await store.nextStepNumber(path)).toBe(8);
    reopened.dispose();
  });

  it('ignores stale anchors, a drop on itself and attempts to take a hidden number without creating history', async () => {
    const { session, state, a, hidden, b } = await setup();
    expect(session.orderSteps({ move: a, to: a })).toBe(false);
    expect(session.orderSteps({ move: a, to: hidden })).toBe(false);
    expect(session.orderSteps({ move: hidden, to: b })).toBe(false);
    expect(session.orderSteps({ move: { ...a }, to: b })).toBe(false);
    expect(session.orderSteps({ insert: step(99), anchor: { ...a }, side: 'before' })).toBe(false);
    expect(session.frame.state).toEqual(state);
    expect(session.canUndo).toBe(false);
    session.dispose();
  });

  it('reserves hidden step 5 when inserting after 4 or before the first visible step', async () => {
    const { session, a, hidden, b, c } = await setup();
    const arrow = session.frame.state.marks[1]!;
    const after = step(90), before = step(40);
    const position = { anchor: a, side: 'after' } as const;
    expect(insertionNumber(session.frame.state, session.frame.shot.image, session.firstStep(), position)).toBe(6);
    session.orderSteps({ insert: after, ...position });
    expect(session.frame.state.marks).toEqual([a, arrow, hidden, after, b, c]);
    session.orderSteps({ insert: before, anchor: a, side: 'before' });
    expect(session.frame.state.marks).toEqual([before, arrow, hidden, a, after, b, c]);
    expect(stepNumbers(session.frame.state.marks, session.firstStep()).get(hidden)).toBe(5);
    session.dispose();
  });

  it('inserts before and after the chosen marker and renumbers later Frames on save, undo and redo', async () => {
    const { session, store, path, storage, state, b, c, open } = await setup();
    const next = await store.frameFromBytes(fakeImage('next').buffer, 'image/png');
    next.state.marks.push(step(10));
    session.insertFrames([next]);
    expect(session.firstStep()).toBe(8);
    expect(session.orderSteps({ insert: step(90), anchor: b, side: 'after' })).toBe(false);
    session.show(0);
    const before = step(80), after = step(250);
    expect(session.orderSteps({ insert: before, anchor: b, side: 'before' })).toBe(true);
    expect(session.orderSteps({ insert: after, anchor: b, side: 'after' })).toBe(true);
    expect(session.frame.state.marks).toEqual([...state.marks.slice(0, 3), before, b, after, c]);
    expect(session.firstStep(1)).toBe(10);
    expect(session.orderSteps({ move: c, to: before })).toBe(true);
    const reordered = structuredClone(session.frame.state);
    expect(reordered.marks).toEqual([...state.marks.slice(0, 3), c, before, b, after]);
    session.show(1);
    session.undo();
    expect(session.current).toBe(0);
    session.undo();
    expect(session.firstStep(1)).toBe(9);
    session.undo();
    expect(session.frame.state).toEqual(state);
    expect(session.firstStep(1)).toBe(8);
    session.redo();
    session.redo();
    session.redo();
    expect(session.frame.state).toEqual(reordered);
    await store.save(path, session.edited());
    session.dispose();
    const tags = demuxFrames(storage.bytes(path)).map(({ image }) => readFake(image).tag);
    expect(tags).toEqual([expect.stringContaining('first=4'), expect.stringContaining('first=10')]);
    const reopened = await open();
    expect(reopened.frame.state).toEqual(reordered);
    expect(reopened.firstStep(1)).toBe(10);
    expect(reopened.frames[1]!.state.marks).toEqual([step(10)]);
    expect(await store.nextStepNumber(path)).toBe(11);
    reopened.dispose();
  });
});
