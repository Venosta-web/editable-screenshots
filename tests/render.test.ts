import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Annotations, Mark } from '../src/marks';
import { drawShot, renderShot, type MarkStyle } from '../src/render';

// Obsidian's `Node.createEl` appends the new element to the node it is called on. Called on a Document,
// that is a second root element, which the DOM refuses. Its global `createEl` makes a detached element.
class HierarchyRequestError extends Error {
  override name = 'HierarchyRequestError';
}

const style: MarkStyle = { mark: '#e33', step: '#e33', stepInk: '#fff', font: 'sans-serif' };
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
    toBlob: (done: (blob: Blob) => void) => done(new Blob(['png'])),
  };
  return canvas;
}

const obsidianDocument = {
  createEl() {
    throw new HierarchyRequestError("Failed to execute 'appendChild' on 'Node': Only one element on document allowed.");
  },
};

const state = (marks: Mark[]): Annotations => ({ version: 1, crop: null, marks });
const pixelate: Mark = { type: 'pixelate', x: 10, y: 10, w: 100, h: 60 };
const highlight: Mark = { type: 'highlight', x: 200, y: 100, w: 80, h: 50 };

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
});
