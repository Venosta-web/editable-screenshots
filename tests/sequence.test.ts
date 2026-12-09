import { describe, expect, it } from 'vitest';
import { emptyAnnotations, stepNumbers, type Annotations, type StepMark } from '../src/marks';
import {
  clampInterval, defaultInterval, firstStepNumbers, fitToImage, maxInterval, minInterval, newFrameId, readSequence,
  sequenceLayout, serializeSequence, type SequenceRecord,
} from '../src/sequence';
import { defaultStepStyle } from '../src/stepStyle';

const step = (x: number, y: number): StepMark => ({ type: 'step', x, y, ...defaultStepStyle });
const fingerprint = 'a'.repeat(64);

function sequence(): SequenceRecord {
  return {
    interval: 1500,
    fingerprint,
    frames: [
      { id: 'k3f9a2b1', original: 'k3f9a2b1.png', state: { version: 1, crop: { x: 10, y: 20, w: 300, h: 200 }, marks: [step(50, 60)] }, burned: true },
      { id: 'p2a7c0d4', original: 'p2a7c0d4.jpg', state: emptyAnnotations(), burned: false },
    ],
  };
}

describe('readSequence', () => {
  it('reads back what it wrote', () => {
    expect(readSequence(serializeSequence(sequence()))).toEqual(sequence());
  });

  it('writes a version, and leaves out what is not set', () => {
    const data = JSON.parse(serializeSequence({ ...sequence(), fingerprint: null })) as Record<string, unknown>;
    expect(data.version).toBe(1);
    expect('fingerprint' in data).toBe(false);
    expect((data.frames as Record<string, unknown>[])[1]).toEqual({ id: 'p2a7c0d4', original: 'p2a7c0d4.jpg', crop: null, marks: [] });
  });

  it('drops Frames it does not understand and keeps the rest', () => {
    const text = JSON.stringify({
      interval: 1500,
      frames: [
        { id: 'aaaa', original: 'aaaa.png', marks: [{ type: 'step', x: 1, y: 2 }, { type: 'unknown' }] },
        { id: 'aaaa', original: 'aaaa.png' },
        { id: 'BAD!', original: 'BAD!.png' },
        { id: 'bbbb', original: 'bbbb.gif' },
        null,
        { id: 'cccc', original: 'cccc.webp', crop: { x: 'no' } },
      ],
    });
    const read = readSequence(text);
    expect(read?.frames.map((frame) => frame.id)).toEqual(['aaaa', 'cccc']);
    expect(read?.frames[0]?.state.marks).toEqual([step(1, 2)]);
    expect(read?.frames[1]?.state.crop).toBeNull();
  });

  it('never lets an Original point outside the sequence’s folder', () => {
    for (const original of ['../secret.png', 'aaaa/../../x.png', 'bbbb.png', '/aaaa.png', 'aaaa.png/']) {
      expect(readSequence(JSON.stringify({ frames: [{ id: 'aaaa', original }] }))).toBeNull();
    }
  });

  it('gives up on what is not a sequence', () => {
    expect(readSequence('not json')).toBeNull();
    expect(readSequence('[]')).toBeNull();
    expect(readSequence('{"frames": []}')).toBeNull();
  });

  it('falls back to the default interval, and keeps it within bounds', () => {
    const frames = [{ id: 'aaaa', original: 'aaaa.png' }];
    expect(readSequence(JSON.stringify({ frames }))?.interval).toBe(defaultInterval);
    expect(readSequence(JSON.stringify({ interval: 1, frames }))?.interval).toBe(minInterval);
    expect(readSequence(JSON.stringify({ interval: 1e9, frames }))?.interval).toBe(maxInterval);
    expect(clampInterval(Number.NaN)).toBe(defaultInterval);
    expect(clampInterval(1234.4)).toBe(1234);
  });

  it('ignores a Fingerprint that is not one', () => {
    expect(readSequence(JSON.stringify({ fingerprint: 'abc', frames: [{ id: 'aaaa', original: 'aaaa.png' }] }))?.fingerprint).toBeNull();
  });
});

describe('fitToImage', () => {
  const state = (crop: Annotations['crop']): Annotations => ({ version: 1, crop, marks: [] });
  it('clamps the crop to the image once its size is known', () => {
    expect(fitToImage(state({ x: 50, y: 0, w: 500, h: 100 }), { width: 200, height: 100 }).crop).toEqual({ x: 50, y: 0, w: 150, h: 100 });
  });
  it('drops a crop that misses the image', () => {
    expect(fitToImage(state({ x: 500, y: 0, w: 10, h: 10 }), { width: 200, height: 100 }).crop).toBeNull();
  });
});

describe('newFrameId', () => {
  it('makes ids that readSequence accepts', () => {
    const id = newFrameId([]);
    expect(readSequence(JSON.stringify({ frames: [{ id, original: `${id}.png` }] }))?.frames[0]?.id).toBe(id);
  });
  it('never repeats a taken id', () => {
    const values = [0.5, 0.5, 0.25];
    const random = () => values.shift() ?? 0.75;
    const first = newFrameId([], () => 0.5);
    expect(newFrameId([first], random)).not.toBe(first);
  });
});

describe('sequenceLayout', () => {
  it('makes the canvas wide and tall enough for every Frame, and centres the smaller ones', () => {
    expect(sequenceLayout([{ width: 800, height: 300 }, { width: 400, height: 600 }, { width: 101, height: 51 }])).toEqual({
      canvas: { width: 800, height: 600 },
      offsets: [{ x: 0, y: 150 }, { x: 200, y: 0 }, { x: 349, y: 274 }],
    });
  });
});

describe('Step marker numbering across Frames', () => {
  it('continues from one Frame to the next', () => {
    const frames: Annotations[] = [
      { version: 1, crop: null, marks: [step(0, 0), { type: 'highlight', x: 0, y: 0, w: 1, h: 1 }, step(1, 1)] },
      emptyAnnotations(),
      { version: 1, crop: null, marks: [step(2, 2), step(3, 3)] },
    ];
    expect(firstStepNumbers(frames)).toEqual([1, 3, 3]);
    expect([...stepNumbers(frames[2]!.marks, 3).values()]).toEqual([3, 4]);
  });
});
