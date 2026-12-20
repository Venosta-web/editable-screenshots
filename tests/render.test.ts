import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultLineStyle } from '../src/lineStyle';
import type { Annotations, Mark } from '../src/marks';
import { burnPixelation, drawLineMark, drawShot, encodingQuality, reencode, renderFrame, renderShot, type MarkStyle } from '../src/render';

// Obsidian's `Node.createEl` appends the new element to the node it is called on. Called on a Document,
// that is a second root element, which the DOM refuses. Its global `createEl` makes a detached element.
class HierarchyRequestError extends Error {
  override name = 'HierarchyRequestError';
}

const style: MarkStyle = { font: 'sans-serif' };
const image = { width: 400, height: 300, close() {} } as unknown as ImageBitmap;

// A 2D context that records what it draws and how deep its save stack goes.
function fakeContext(canvas: object) {
  const calls: string[] = [];
  let depth = 0;
  const ctx = new Proxy<Record<string | symbol, unknown>>({ canvas }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'depth') return depth;
      return (...args: unknown[]) => {
        if (key === 'save') depth += 1;
        if (key === 'restore') depth -= 1;
        calls.push(`${String(key)}(${args.filter((arg) => typeof arg === 'number').join(',')})`);
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D & { depth: number }, calls };
}

function fakeCanvas() {
  const canvas = {
    width: 0,
    height: 0,
    ownerDocument: obsidianDocument,
    getContext: () => fakeContext(canvas).ctx,
    toBlob: (done: (blob: Blob | null) => void) => done(new Blob(['png'])),
  };
  return canvas;
}

const obsidianDocument = {
  createEl() {
    throw new HierarchyRequestError("Failed to execute 'appendChild' on 'Node': Only one element on document allowed.");
  },
};

const state = (marks: Mark[]): Annotations => ({ version: 1, crop: null, marks, textAreas: [] });
const pixelate: Mark = { type: 'pixelate', x: 10, y: 10, w: 100, h: 60 };
const highlight: Mark = { type: 'highlight', x: 200, y: 100, w: 80, h: 50, ...defaultLineStyle };

it('draws each line mark in its own colour and scales its stroke without moving its bounds or tip', () => {
  const { ctx, calls } = fakeContext(fakeCanvas());
  drawLineMark(ctx, { ...highlight, size: 'small', colour: '#1971c2' }, 1);
  expect(ctx.strokeStyle).toBe('#1971c2');
  expect(ctx.lineWidth).toBe(2);
  expect(calls).toContain('strokeRect(200,100,80,50)');
  drawLineMark(ctx, { type: 'arrow', x1: 10, y1: 30, x2: 110, y2: 30, size: 'medium', colour: '#2f9e44' }, 1);
  expect(ctx.strokeStyle).toBe('#2f9e44');
  expect(ctx.fillStyle).toBe('#2f9e44');
  expect(ctx.lineWidth).toBe(3);
  expect(calls).toContain('lineTo(98.8,30)');
  calls.length = 0;
  drawLineMark(ctx, { type: 'arrow', x1: 10, y1: 30, x2: 110, y2: 30, size: 'large', colour: '#2f9e44' }, 1);
  expect(ctx.lineWidth).toBe(4.5);
  expect(calls).toContain('moveTo(110,30)');
  expect(calls).toContain('lineTo(94.6,30)');
});

it('outlines each selected mark, only shows handles for one and keeps the saved image clear of selection UI', () => {
  const { ctx, calls } = fakeContext(fakeCanvas());
  const view = { x: 0, y: 0, w: 400, h: 300 };
  const marks = [highlight, { ...highlight, x: 30, y: 20 }];
  const shot = state(marks);
  drawShot(ctx, image, shot, style, { view, selected: marks });
  expect(calls).toContain('strokeRect(196,96,88,58)');
  expect(calls).toContain('strokeRect(26,16,88,58)');
  expect(calls.some((call) => call.startsWith('rect('))).toBe(false);
  calls.length = 0;
  drawShot(ctx, image, shot, style, { view, selected: [highlight] });
  expect(calls.some((call) => call.startsWith('rect('))).toBe(true);
  expect(calls).not.toContain('strokeRect(26,16,88,58)');
  calls.length = 0;
  drawShot(ctx, image, shot, style, { view });
  expect(calls.filter((call) => call.startsWith('strokeRect'))).toEqual(['strokeRect(200,100,80,50)', 'strokeRect(30,20,80,50)']);
});

describe('drawing a pixelated area', () => {
  beforeEach(() => {
    vi.stubGlobal('createEl', () => fakeCanvas());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('paints the marks after it and leaves the context as it found it', () => {
    const canvas = fakeCanvas();
    const { ctx, calls } = fakeContext(canvas);
    drawShot(ctx, image, state([pixelate, highlight]), style, { view: { x: 0, y: 0, w: 400, h: 300 } });
    expect(calls).toContain('strokeRect(200,100,80,50)');
    expect(ctx.depth).toBe(0);
  });

  it('saves an image that has one', async () => {
    await expect(renderShot(image, state([pixelate]), style, 'image/png', 'failed'))
      .resolves.toBeInstanceOf(ArrayBuffer);
  });

  it('draws off-crop pixelation and redaction in the full preview with the saved block size', () => {
    const crop = { x: 200, y: 100, w: 100, h: 100 };
    const marks = state([pixelate, { type: 'redact', x: 12, y: 10, w: 10, h: 20, fill: '#000000' }]);
    marks.crop = crop;
    const { ctx, calls } = fakeContext(fakeCanvas());
    const large = { width: 1920, height: 1080 } as ImageBitmap;
    drawShot(ctx, large, marks, style, { view: crop });
    expect(calls.filter((s) => s.startsWith('drawImage('))).toEqual(['drawImage(0,0)']);
    calls.length = 0;
    drawShot(ctx, large, marks, style, { view: { x: 0, y: 0, w: 1920, h: 1080 }, showHidden: true });
    expect(calls.filter((s) => s.startsWith('drawImage(') || s.startsWith('fillRect('))).toEqual([
      'drawImage(0,0)', 'drawImage(0,0,10,6,10,10,100,60)', 'fillRect(12,10,10,20)',
    ]);
    expect(marks.crop).toEqual(crop);
  });

  it('rejects a preview instead of silently omitting pixelation if a canvas is unavailable', () => {
    vi.stubGlobal('createEl', () => ({ getContext: () => null }));
    const { ctx } = fakeContext(fakeCanvas());
    expect(() => drawShot(ctx, image, state([pixelate]), style,
      { view: { x: 0, y: 0, w: 400, h: 300 }, showHidden: true })).toThrow(/pixelation/);
  });
});

describe('burning pixelation into the Original', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the whole image and draws only the pixelation', async () => {
    const canvases: { canvas: ReturnType<typeof fakeCanvas>; calls: string[] }[] = [];
    vi.stubGlobal('createEl', () => {
      const canvas = fakeCanvas();
      const { ctx, calls } = fakeContext(canvas);
      canvas.getContext = () => ctx;
      canvases.push({ canvas, calls });
      return canvas;
    });
    const cropped: Annotations = { version: 1, crop: { x: 50, y: 50, w: 100, h: 100 }, marks: [highlight, pixelate], textAreas: [] };
    await expect(burnPixelation(image, cropped, style, 'image/png', 'failed')).resolves.toBeInstanceOf(ArrayBuffer);
    const [main] = canvases;
    expect(main?.canvas.width).toBe(400);
    expect(main?.canvas.height).toBe(300);
    expect(main?.calls[0]).toBe('drawImage(0,0)');
    expect(main?.calls).toContain('drawImage(0,0,10,6,10,10,100,60)');
    expect(main?.calls.some((call) => call.startsWith('strokeRect'))).toBe(false);
  });
});

describe('rendering a Frame of a Screenshot sequence', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fills the whole canvas, centres the crop and cuts off everything outside it', async () => {
    const canvases: { canvas: ReturnType<typeof fakeCanvas>; calls: string[]; type?: string }[] = [];
    vi.stubGlobal('createEl', () => {
      const canvas = fakeCanvas();
      const { ctx, calls } = fakeContext(canvas);
      const entry: (typeof canvases)[number] = { canvas, calls };
      canvas.getContext = () => ctx;
      canvas.toBlob = (done: (blob: Blob) => void, type?: string) => {
        entry.type = type;
        done(new Blob(['webp']));
      };
      canvases.push(entry);
      return canvas;
    });
    const cropped: Annotations = { version: 1, crop: { x: 50, y: 40, w: 200, h: 100 }, marks: [], textAreas: [] };
    const placement = { canvas: { width: 600, height: 400 }, offset: { x: 200, y: 150 }, firstStep: 4 };
    await expect(renderFrame(image, cropped, style, placement, 'failed')).resolves.toBeInstanceOf(ArrayBuffer);
    const [main] = canvases;
    expect([main?.canvas.width, main?.canvas.height, main?.type]).toEqual([600, 400, 'image/webp']);
    const clip = main?.calls.indexOf('clip()') ?? -1;
    expect(main?.calls.slice(0, clip + 1)).toEqual(['translate(200,150)', 'beginPath()', 'rect(0,0,200,100)', 'clip()']);
    expect(main?.calls).toContain('translate(-50,-40)');
  });
});

describe('reencode', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws the whole image unchanged and encodes it in the type asked for', async () => {
    let type: string | undefined;
    let calls: string[] = [];
    let size: number[] = [];
    vi.stubGlobal('createEl', () => {
      const canvas = fakeCanvas();
      const context = fakeContext(canvas);
      calls = context.calls;
      canvas.getContext = () => context.ctx;
      canvas.toBlob = (done: (blob: Blob) => void, asked?: string) => {
        type = asked;
        size = [canvas.width, canvas.height];
        done(new Blob(['jpeg']));
      };
      return canvas;
    });
    await expect(reencode(image, 'image/jpeg', 'failed')).resolves.toBeInstanceOf(ArrayBuffer);
    expect([size, type, calls]).toEqual([[400, 300], 'image/jpeg', ['drawImage(0,0)']]);
  });

  it('fails with the message given when the image can\'t be encoded', async () => {
    vi.stubGlobal('createEl', () => {
      const canvas = fakeCanvas();
      canvas.getContext = () => fakeContext(canvas).ctx;
      canvas.toBlob = (done: (blob: Blob | null) => void) => done(null);
      return canvas;
    });
    await expect(reencode(image, 'image/png', 'failed')).rejects.toThrow('failed');
  });
});

describe('encodingQuality', () => {
  it('saves WebP losslessly and JPEG at 0.92', () => {
    expect(encodingQuality('image/webp')).toBe(1);
    expect(encodingQuality('image/jpeg')).toBe(0.92);
  });
});
