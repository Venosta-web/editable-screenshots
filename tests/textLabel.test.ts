import { describe, expect, it } from 'vitest';
import { componentsOf, layoutOf, readPresets } from '../src/annotationPresets';
import { EditSession } from '../src/editSession';
import { defaultLineStyle } from '../src/lineStyle';
import { placeInMargin, withMargins } from '../src/margins';
import { MarkClipboard } from '../src/markClipboard';
import { clippedItems, fitSelection, moveSelection } from '../src/markSelection';
import { dragHandle, emptyAnnotations, hitMark, markHandles, resizeMark, serializeAnnotations } from '../src/marks';
import { transferAnnotations } from '../src/replacement';
import { supportsEditingFormat } from '../src/sequence';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { labelBox, labelStyles, labelTarget, lineStart, type TextLabel } from '../src/textLabel';
import { fakeImage, FakeRenderer } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';

const crop = { x: 40, y: 20, w: 400, h: 300 };
const margins = { left: 210, right: 0, top: 0, bottom: 0, fill: null };
const view = withMargins(crop, margins);
const label: TextLabel = {
  type: 'label', x: -150, y: 60, w: 170, h: 54, margin: true, target: { x: 150, y: 100 },
  text: 'Größe prüfen\nÄnderungen übernehmen', style: 'warning', background: true, monospace: false,
};

function setup() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const open = async (path: string) => new EditSession(await store.load(path), (shot) => store.copyOf(shot));
  return { storage, store, open };
}

describe('Text labels', () => {
  it('places a label inside the Canvas, starts the line at its edge and moves its target independently', () => {
    const box = labelBox({ width: 100, height: 40 }, 1, view, { x: -200, y: 310 });
    expect(box).toEqual({ x: -170, y: 280, w: 100, h: 40 });
    expect(labelBox({ width: 800, height: 60 }, 2, crop)).toEqual({ x: 40, y: 155, w: 400, h: 30 });
    expect(labelTarget(box, crop)).toEqual({ x: 340, y: 95 });
    expect(labelTarget(box, crop, { x: 60, y: 70, w: 101, h: 30 })).toEqual({ x: 111, y: 85 });
    expect(labelTarget(box, crop, box)).toEqual(labelTarget(box, crop));
    expect(lineStart(box, { x: 50, y: 300 })).toEqual({ x: -70, y: 300 });
    expect(lineStart(box, { x: -120, y: 300 })).toBeNull();
    const mark = structuredClone(label);
    expect(hitMark([mark], { x: -85, y: 70 }, 1)).toBe(mark);
    expect(markHandles(mark)).toContainEqual({ handle: 'end', ...label.target });
    dragHandle(mark, 'end', { x: 180.1, y: 82.6 }, 4);
    resizeMark(mark, 2, -1, 4);
    expect(mark).toEqual({ ...label, target: { x: 182, y: 82 } });
    moveSelection([mark], view, 220, 0);
    placeInMargin(mark, crop);
    expect(mark.margin).toBeUndefined();
    dragHandle(mark, 'end', { x: -110, y: 75 }, 4);
    placeInMargin(mark, crop);
    expect(mark.margin).toBe(true);
    expect(clippedItems([mark], crop).get('label')).toBe(1);
    fitSelection([mark], crop);
    expect(clippedItems([mark], crop).size).toBe(0);
  });

  it('keeps the target fixed on a drag and carries it with a group or a copy', () => {
    const mark = structuredClone(label);
    moveSelection([mark], view, 15, 20, 1, true);
    expect(mark).toEqual({ ...label, x: -135, y: 80 });
    const step = { type: 'step' as const, x: 125, y: 60, ...defaultStepStyle };
    moveSelection([step, mark], view, 10, 5);
    expect(mark.target).toEqual({ x: 160, y: 105 });
    const clipboard = new MarkClipboard();
    clipboard.copy({ ...emptyAnnotations(), crop, margins, marks: [mark] }, [mark], { setData() {} });
    expect(clipboard.read(null)).toEqual([{ ...mark, x: -165, y: 65, target: { x: 120, y: 85 } }]);
    expect(clipboard.read(crop)).toEqual([mark]);
  });

  it('saves a German callout, undoes a move and a duplicate, then reopens and edits it without changing the Original', async () => {
    const { storage, store, open } = setup();
    const path = 'guide.png', original = fakeImage('guide', 480, 360);
    storage.put(path, original);
    const session = await open(path);
    session.paste([structuredClone(label)], crop, margins);
    session.change(() => moveSelection(session.frame.state.marks, view, 12, 4));
    session.undo();
    expect(session.frame.state.marks).toEqual([label]);
    session.redo();
    const [copy] = session.duplicate(session.frame.state.marks, view);
    expect(copy).toEqual({ ...label, x: -122, y: 80, target: { x: 166, y: 116 } });
    session.undo();
    const moved = { ...label, x: -138, y: 64 };
    expect(session.frame.state.marks).toEqual([moved]);
    await store.save(path, session.edited());
    session.dispose();
    expect(JSON.parse(storage.text('_originals/guide.json'))).toMatchObject({ version: 5, margins, marks: [moved] });
    const reopened = await open(path);
    expect(reopened.frame.state.marks).toEqual([moved]);
    const edited = { ...moved, text: 'Änderungen\n\n  speichern', target: null, background: false };
    reopened.change(() => { reopened.frame.state.marks[0] = edited; });
    await store.save(path, reopened.edited());
    reopened.dispose();
    expect(storage.bytes('_originals/guide.png')).toEqual(original);
    const final = await open(path);
    expect(final.frame.state.marks).toEqual([edited]);
    expect(final.frame.state.textAreas).toEqual([]);
    final.dispose();
  });

  it('preserves every style and indentation on the second Frame of a sequence', async () => {
    const { storage, store, open } = setup();
    const path = 'setup.webp';
    storage.put(path, fakeImage('first', 480, 360));
    const session = await open(path);
    session.insertFrames([await store.frameFromBytes(fakeImage('second', 480, 360).buffer, 'image/png')]);
    const marks = labelStyles.map((style, index) => ({
      ...label, style, text: '\tKürzel\nStrg + S', y: 30 + index * 64, monospace: index >= 2, background: index !== 0,
    }));
    session.paste(marks, crop, margins);
    await store.save(path, session.edited());
    session.dispose();
    expect(JSON.parse(storage.text('_originals/setup.frames/sequence.json'))).toMatchObject({ version: 5 });
    const reopened = await open(path);
    expect(reopened.frames.map(({ state }) => state.marks)).toEqual([[], marks]);
    reopened.dispose();
  });

  it('applies labels, targets and optional margins from a vault preset at the new scale in one Undo step', async () => {
    const { storage, open } = setup();
    const source = { ...emptyAnnotations(), crop, margins, marks: [label] };
    expect([...componentsOf(source).keys()]).toEqual(['crop', 'margins', 'label']);
    const size = { width: 480, height: 360 };
    const layout = layoutOf(source, size, ['label', 'margins']);
    const [preset] = readPresets(JSON.parse(JSON.stringify([{ name: 'Warnung', ...layout }])));
    expect(layoutOf(source, size, ['label']).state.margins).toBeUndefined();
    storage.put('new.png', fakeImage('new', 960, 720));
    const session = await open('new.png');
    const step = { type: 'step' as const, x: 150, y: 140, ...defaultStepStyle };
    session.paste([step], crop);
    const scaled = { ...label, x: -300, y: 120, w: 340, h: 108, target: { x: 300, y: 200 } };
    expect(session.applyLayout(preset!)).toEqual([scaled]);
    expect(session.frame.state).toMatchObject({ crop, marks: [step, scaled], margins: { ...margins, left: 420 } });
    session.undo();
    expect(session.frame.state).toEqual({ ...emptyAnnotations(), crop, marks: [step] });
    session.dispose();
  });

  it('flags a connecting line that would lose its target during replacement', () => {
    const mark = { ...label, x: 20, target: { x: 460, y: 170 } };
    placeInMargin(mark, { x: 0, y: 0, w: 480, h: 360 });
    const size = { width: 480, height: 360 };
    const aligned = transferAnnotations({ ...emptyAnnotations(), marks: [mark] }, size, size, { x: 30, y: 0, w: 480, h: 360 });
    expect(aligned.missing).toBe(true);
    expect(aligned.outside.get('label')).toBe(1);
    expect(mark.target.x).toBe(460);
  });

  it('protects the entire still, sequence or preset when a label cannot be read', () => {
    for (const change of [{ text: '  ' }, { style: 'unknown' }, { w: 0 }, { monospace: 1 }, { target: { x: 2 } }]) {
      const state = { ...emptyAnnotations(), marks: [label, { ...label, ...change }] };
      expect(supportsEditingFormat(JSON.stringify({ ...state, version: 5 }))).toBe(false);
      expect(supportsEditingFormat(JSON.stringify({ version: 5, frames: [{}, state] }))).toBe(false);
      expect(readPresets([{ name: 'Broken', width: 480, height: 360, state }])).toEqual([]);
    }
    expect(JSON.parse(serializeAnnotations({ ...emptyAnnotations(), margins }))).toMatchObject({ version: 4 });
  });
});
