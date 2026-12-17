import type { App } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { AlignmentModal } from '../src/alignmentModal';
import { stringsFor } from '../src/i18n';
import { emptyAnnotations } from '../src/marks';
import { drawShot } from '../src/render';
import type { Shot } from '../src/store/store';

// Keep the dialog's real event handlers. The pixel suite separately exercises the real canvas.
vi.mock('../src/render', () => ({ drawShot: vi.fn(), drawCropFrame: vi.fn() }));
vi.mock('obsidian', () => ({
  Modal: class {
    modalEl = { addClass() {} };
    titleEl = { setText() {} };
    contentEl = new Control();
    onClose() {}
    close() { this.onClose(); }
  },
}));

const controls = new Map<string, Control>();
class Control extends EventTarget {
  disabled = false;
  value = '';
  textContent = '';
  validity = { valid: true };
  get valueAsNumber() { return Number(this.value); }
  createEl(tag: string, options: { text?: string; type?: string; value?: string; cls?: string } = {}) {
    const child = new Control();
    child.value = options.value ?? '';
    controls.set(options.type ?? options.text ?? options.cls ?? tag, child);
    return child;
  }
  createDiv(options: { cls: string }) { return this.createEl('div', options); }
  createSpan() { return new Control(); }
  getContext() { return {}; }
  getBoundingClientRect() { return { width: 80, height: 45 }; }
  setPointerCapture() {}
  setText(text: string) { this.textContent = text; }
  empty() {}
  focus() {}
  fire(type: string, props = {}) { this.dispatchEvent(Object.assign(new Event(type), props)); }
}

const t = stringsFor('en');
function openDialog() {
  controls.clear();
  const state = emptyAnnotations();
  state.marks.push({ type: 'redact', x: 2, y: 3, w: 6, h: 5, fill: '#112233' });
  const shot = { image: { width: 80, height: 60 } } as Shot;
  const capture = { width: 160, height: 90 } as ImageBitmap;
  const done = vi.fn();
  const dialog = new AlignmentModal({} as App, t, { shot, state }, capture, { font: 'sans-serif' }, done);
  dialog.onOpen();
  return {
    dialog, done, state, stage: controls.get('editable-screenshots-stage')!, canvas: controls.get('canvas')!,
    warning: controls.get('editable-screenshots-alignment-warning')!, apply: controls.get(t.applyPlacement)!,
    overlay: () => vi.mocked(drawShot).mock.lastCall![4].overlay!,
  };
}

describe('Alignment dialog', () => {
  it('uses the preview scale for dragging and returns the same bounds without the old image or opacity', () => {
    const { done, stage, canvas, overlay, apply } = openDialog();
    expect(overlay().bounds).toEqual({ x: 0, y: 0, w: 160, h: 90 });
    const placement = controls.get('dropdown')!;
    placement.value = 'pixels';
    placement.fire('change');
    const size = controls.get('number')!;
    size.value = '125';
    size.fire('input');
    canvas.fire('pointerdown', { pointerId: 1, button: 0, clientX: 16, clientY: 10 });
    canvas.fire('pointermove', { pointerId: 1, clientX: 19, clientY: 15 });
    canvas.fire('lostpointercapture');
    stage.fire('keydown', { key: 'ArrowRight', shiftKey: true });
    stage.fire('keydown', { key: 'ArrowUp' });
    const opacity = controls.get('range')!;
    opacity.value = '0';
    opacity.fire('input');
    const expected = { x: 16, y: 9, w: 100, h: 75 };
    expect(overlay()).toMatchObject({ bounds: expected, opacity: 0 });
    expect(apply.disabled).toBe(false);
    expect(done).not.toHaveBeenCalled();
    apply.fire('click');
    expect(done).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it('reports a partial mask, prevents losing it and can reset or cancel without changing the edit', () => {
    const { done, dialog, state, stage, warning, apply, overlay } = openDialog();
    const before = structuredClone(state);
    stage.fire('keydown', { key: 'ArrowLeft', shiftKey: true });
    expect(warning.textContent).toContain('Redaction');
    expect(apply.disabled).toBe(false);
    stage.fire('keydown', { key: 'ArrowLeft', shiftKey: true });
    expect(apply.disabled).toBe(true);
    controls.get(t.resetPlacement)!.fire('click');
    expect(warning.textContent).toBe('');
    expect(apply.disabled).toBe(false);
    expect(overlay().bounds).toEqual({ x: 0, y: 0, w: 160, h: 90 });
    dialog.close();
    expect(done).toHaveBeenCalledExactlyOnceWith(null);
    expect(state).toEqual(before);
  });
});
