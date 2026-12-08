// The Screenshot editor: a modal with tool buttons, the image and a one-line hint for the current tool.
import { App, Modal, Notice, setIcon, type TFile } from 'obsidian';
import { strings, type Strings } from './i18n';
import {
  isMod, hasOtherModifier, deleteKeys, redoCode, saveCode, shortcutLabel, toolKeys, tools, undoCode, type ToolId,
} from './keys';
import {
  clampRect, cropOf, dragHandle, fullCrop, handleAt, hitMark, markHandles, markVisible, moveMark, rectBetween,
  rectHandles, resizeRect, roundMark, shotUnit, stepNumbers,
  type Annotations, type Handle, type Mark, type Point, type Rect,
} from './marks';
import { drawCropFrame, drawShot, type MarkStyle } from './render';

export interface Shot {
  /** The bytes of the Original, or of the image itself when it has none yet. */
  bytes: ArrayBuffer;
  image: ImageBitmap;
  hasOriginal: boolean;
  state: Annotations;
  /** The pixelation already burned into the Original, as `pixelationKey` gives it, or null. */
  burnedAreas: string | null;
}

export interface EditorHost {
  load(file: TFile): Promise<Shot>;
  save(file: TFile, shot: Shot, state: Annotations, unchanged: boolean): Promise<void>;
  style(): MarkStyle;
  onClosed(): void;
}

type Drag =
  | { kind: 'move'; mark: Mark; last: Point; before: string; moved: boolean }
  | { kind: 'resize'; mark: Mark; handle: Handle; before: string; moved: boolean }
  | { kind: 'crop'; handle: Handle; from: Rect }
  | { kind: 'draw'; start: Point };

// The pointer shape over a handle or a mark that can be dragged, as the stage's data-hover attribute.
const handleCursors: Record<Handle, string> = {
  nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw', n: 'ns', s: 'ns', e: 'ew', w: 'ew', start: 'move', end: 'move',
};

type Shape = Mark | ({ type: 'crop' } & Rect);

export class ScreenshotEditor extends Modal {
  private readonly t: Strings = strings();
  private tool: ToolId = 'select';
  private history: string[] = [];
  /** States undone since the last change, for Redo. */
  private future: string[] = [];
  private selected: Mark | null = null;
  private drag: Drag | null = null;
  private draft: Mark | null = null;
  private cropDraft: Rect | null = null;
  private shot: Shot | null = null;
  private state: Annotations | null = null;
  private initial = '';
  private opened = false;
  private closing = false;
  private saving = false;
  private discardArmed = false;
  private frame = 0;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolButtons = new Map<ToolId, HTMLButtonElement>();
  private stage!: HTMLDivElement;
  private canvas!: HTMLCanvasElement;
  private status!: HTMLDivElement;
  private undoButton!: HTMLButtonElement;
  private redoButton!: HTMLButtonElement;
  private saveButton!: HTMLButtonElement;

  constructor(app: App, private readonly file: TFile, private readonly host: EditorHost) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    this.opened = true;
    this.modalEl.addClass('editable-screenshots-modal');
    this.titleEl.setText(t.editorTitle(this.file.name));
    const { contentEl } = this;
    const toolbar = contentEl.createDiv({ cls: 'editable-screenshots-toolbar', attr: { role: 'toolbar', 'aria-label': t.tools } });
    const button = (parent: HTMLElement, label: string, { icon, keys, cls = '' }: { icon?: string; keys?: string | null; cls?: string }) => {
      const element = parent.createEl('button', { cls: `editable-screenshots-button ${cls}`.trim(), attr: { type: 'button' } });
      if (icon) setIcon(element.createSpan({ cls: 'editable-screenshots-icon', attr: { 'aria-hidden': 'true' } }), icon);
      element.createSpan({ text: label });
      if (keys) element.createEl('kbd', { cls: 'editable-screenshots-key', text: keys });
      return element;
    };
    for (const tool of tools) {
      const element = button(toolbar, tool.label(t), { icon: tool.icon, keys: toolKeys(t, tool) });
      element.setAttribute('aria-pressed', 'false');
      element.addEventListener('click', () => {
        this.setTool(tool.id);
        this.stage.focus();
      });
      this.toolButtons.set(tool.id, element);
    }
    const actions = toolbar.createDiv({ cls: 'editable-screenshots-actions' });
    this.undoButton = button(actions, t.undo, { icon: 'undo-2', keys: shortcutLabel(t, undoCode) });
    this.undoButton.addEventListener('click', () => this.undo());
    this.redoButton = button(actions, t.redo, { icon: 'redo-2', keys: shortcutLabel(t, undoCode, true) });
    this.redoButton.addEventListener('click', () => this.redo());
    button(actions, t.cancel, {}).addEventListener('click', () => this.dismiss());
    this.saveButton = button(actions, t.save, { keys: shortcutLabel(t, saveCode), cls: 'mod-cta' });
    this.saveButton.addEventListener('click', () => void this.save());

    this.stage = contentEl.createDiv({ cls: 'editable-screenshots-stage', attr: { tabindex: '0' } });
    this.canvas = this.stage.createEl('canvas', { attr: { role: 'img', 'aria-label': t.imageLabel(this.file.name) } });
    this.status = contentEl.createDiv({ cls: 'editable-screenshots-status', attr: { 'aria-live': 'polite' } });

    this.modalEl.addEventListener('keydown', this.onKey);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerleave', () => { delete this.stage.dataset.hover; });
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.status.setText(t.loading);
    this.updateControls();
    void this.start();
  }

  private async start(): Promise<void> {
    let shot: Shot;
    try {
      shot = await this.host.load(this.file);
    } catch (error) {
      console.error('Editable Screenshots: the image could not be loaded', error);
      new Notice(this.t.openFailed);
      this.dismiss();
      return;
    }
    if (!this.opened) {
      shot.image.close();
      return;
    }
    this.shot = shot;
    this.state = shot.state;
    this.initial = JSON.stringify(this.state);
    this.ctx = this.canvas.getContext('2d');
    this.setTool('select');
    this.updateControls();
    this.stage.focus();
  }

  private get image(): ImageBitmap {
    return this.shot!.image;
  }

  private view(): Rect {
    return this.tool === 'crop' ? fullCrop(this.image) : cropOf(this.state!, this.image);
  }

  private unit(): number {
    return shotUnit(cropOf(this.state!, this.image).w);
  }

  private isDirty(): boolean {
    return Boolean(this.state) && JSON.stringify(this.state) !== this.initial;
  }

  private setTool(id: ToolId): void {
    this.tool = id;
    this.draft = null;
    this.cropDraft = null;
    if (id !== 'select' && id !== 'step') this.selected = null;
    for (const [tool, element] of this.toolButtons) element.setAttribute('aria-pressed', String(tool === id));
    this.stage.dataset.tool = id;
    this.showHint();
    this.render();
  }

  private showHint(): void {
    if (!this.state) return;
    const { t } = this;
    const tool = tools.find(({ id }) => id === this.tool)!;
    const hint = tool.id === 'step' ? t.toolStepHint(stepNumbers(this.state.marks).size + 1) : tool.hint(t);
    this.status.setText(`${tool.label(t)}: ${hint}`);
  }

  private updateControls(): void {
    this.undoButton.disabled = !this.history.length;
    this.redoButton.disabled = !this.future.length;
    this.saveButton.disabled = !this.state || this.saving;
  }

  private point(event: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    const view = this.view();
    const x = view.x + (event.clientX - rect.left) * (view.w / rect.width);
    const y = view.y + (event.clientY - rect.top) * (view.h / rect.height);
    return { x: Math.min(Math.max(x, 0), this.image.width), y: Math.min(Math.max(y, 0), this.image.height) };
  }

  private commit(change: () => void): void {
    this.record(JSON.stringify(this.state));
    change();
    this.changed();
  }

  // Remembers the state before a change for Undo. A new change ends what Redo could bring back.
  private record(before: string): void {
    this.history.push(before);
    this.future = [];
  }

  private changed(): void {
    this.discardArmed = false;
    this.updateControls();
    this.showHint();
    this.render();
  }

  private undo(): void {
    if (!this.state || !this.history.length) return;
    this.future.push(JSON.stringify(this.state));
    this.state = JSON.parse(this.history.pop()!) as Annotations;
    this.selected = null;
    this.drag = null;
    this.draft = null;
    this.changed();
  }

  private redo(): void {
    if (!this.state || !this.future.length) return;
    this.history.push(JSON.stringify(this.state));
    this.state = JSON.parse(this.future.pop()!) as Annotations;
    this.selected = null;
    this.drag = null;
    this.draft = null;
    this.changed();
  }

  private deleteSelected(): void {
    const mark = this.selected;
    if (!mark || !this.state) return;
    this.commit(() => {
      this.state!.marks.splice(this.state!.marks.indexOf(mark), 1);
      this.selected = null;
    });
  }

  private onKey = (event: KeyboardEvent): void => {
    if (event.isComposing || !this.state) return;
    if (isMod(event) && !event.altKey) {
      const tool = tools.find(({ code, shift }) => code && code === event.code && Boolean(shift) === event.shiftKey);
      if (tool) this.setTool(tool.id);
      else if (event.code === undoCode && !event.shiftKey) this.undo();
      else if ((event.code === undoCode && event.shiftKey) || (event.code === redoCode && !event.shiftKey)) this.redo();
      else if (event.code === saveCode && !event.shiftKey) void this.save();
      else return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (hasOtherModifier(event)) return;
    const target = event.target as HTMLElement | null;
    if (deleteKeys.includes(event.key) && this.selected) this.deleteSelected();
    else if (event.key === 'Enter' && target?.tagName !== 'BUTTON') void this.save();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.state || this.drag) return;
    this.stage.focus();
    const point = this.point(event);
    const reach = 7 * this.unit();
    const markHandle = this.tool === 'select' && this.selected ? handleAt(markHandles(this.selected), point, reach) : null;
    const cropHandle = this.tool === 'crop' ? handleAt(rectHandles(cropOf(this.state, this.image)), point, reach) : null;
    if (markHandle && this.selected) {
      this.drag = { kind: 'resize', mark: this.selected, handle: markHandle, before: JSON.stringify(this.state), moved: false };
    } else if (cropHandle) {
      this.drag = { kind: 'crop', handle: cropHandle, from: cropOf(this.state, this.image) };
    } else if (this.tool === 'select' || this.tool === 'step') {
      const crop = cropOf(this.state, this.image);
      const hit = hitMark(this.state.marks.filter((mark) => markVisible(mark, crop)), point, this.unit());
      if (hit && (this.tool === 'select' || hit.type === 'step')) {
        this.selected = hit;
        this.drag = { kind: 'move', mark: hit, last: point, before: JSON.stringify(this.state), moved: false };
      } else if (this.tool === 'select') {
        this.selected = null;
      } else {
        const mark: Mark = { type: 'step', x: Math.round(point.x), y: Math.round(point.y) };
        this.commit(() => this.state!.marks.push(mark));
        this.selected = mark;
      }
    } else {
      this.drag = { kind: 'draw', start: point };
    }
    if (this.drag) this.canvas.setPointerCapture(event.pointerId);
    this.render();
  };

  private onPointerMove = (event: PointerEvent): void => {
    const { drag } = this;
    const point = this.point(event);
    if (!drag) {
      this.updateHover(point);
      return;
    }
    if (drag.kind === 'resize') {
      dragHandle(drag.mark, drag.handle, point, 4 * this.unit());
      drag.moved = true;
    } else if (drag.kind === 'crop') {
      this.cropDraft = clampRect(resizeRect(drag.from, drag.handle, point, 8 * this.unit()), this.image);
    } else if (drag.kind === 'move') {
      moveMark(drag.mark, point.x - drag.last.x, point.y - drag.last.y);
      drag.last = point;
      drag.moved = true;
    } else {
      const shape = this.shape(drag.start, point);
      if (shape.type === 'crop') this.cropDraft = shape;
      else this.draft = shape;
    }
    this.render();
  };

  private onPointerUp = (event: PointerEvent): void => {
    const { drag } = this;
    if (!drag || !this.state) return;
    this.drag = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (drag.kind === 'move' || drag.kind === 'resize') {
      if (drag.moved) {
        roundMark(drag.mark);
        this.record(drag.before);
        this.changed();
      }
      return;
    }
    if (drag.kind === 'crop') {
      const rect = this.cropDraft;
      this.cropDraft = null;
      if (rect) this.applyCrop({ x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) }, true);
      else this.render();
      return;
    }
    const shape = this.shape(drag.start, this.point(event));
    this.draft = null;
    this.cropDraft = null;
    const minimum = 4 * this.unit();
    const big = shape.type === 'arrow'
      ? Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= minimum * 2
      : shape.type !== 'step' && shape.w >= minimum && shape.h >= minimum;
    if (!big) {
      this.render();
      this.status.setText(shape.type === 'arrow' ? this.t.tooShort : this.t.tooSmall);
      return;
    }
    if (shape.type === 'crop') this.applyCrop(shape);
    else this.commit(() => this.state!.marks.push(shape));
  };

  private onPointerCancel = (): void => {
    const drag = this.drag;
    if ((drag?.kind === 'move' || drag?.kind === 'resize') && drag.moved) this.state = JSON.parse(drag.before) as Annotations;
    this.drag = null;
    this.draft = null;
    this.cropDraft = null;
    this.selected = null;
    this.render();
  };

  // Shows what a press would grab: a handle to resize, a mark to move, or nothing beyond the tool's own pointer.
  private updateHover(point: Point): void {
    if (!this.state) return;
    const reach = 7 * this.unit();
    let hover: string | null = null;
    if (this.tool === 'crop') {
      const handle = handleAt(rectHandles(cropOf(this.state, this.image)), point, reach);
      hover = handle ? handleCursors[handle] : null;
    } else if (this.tool === 'select' || this.tool === 'step') {
      const handle = this.tool === 'select' && this.selected ? handleAt(markHandles(this.selected), point, reach) : null;
      const crop = cropOf(this.state, this.image);
      const hit = handle ? null : hitMark(this.state.marks.filter((mark) => markVisible(mark, crop)), point, this.unit());
      if (handle) hover = handleCursors[handle];
      else if (hit && (this.tool === 'select' || hit.type === 'step')) hover = 'move';
    }
    if (hover) this.stage.dataset.hover = hover;
    else delete this.stage.dataset.hover;
  }

  private shape(start: Point, end: Point): Shape {
    if (this.tool === 'arrow') {
      return { type: 'arrow', x1: Math.round(start.x), y1: Math.round(start.y), x2: Math.round(end.x), y2: Math.round(end.y) };
    }
    const rect = clampRect(rectBetween(start, end), this.image);
    if (this.tool === 'crop') return { type: 'crop', ...rect };
    return { type: this.tool === 'pixelate' ? 'pixelate' : 'highlight', ...rect };
  }

  // A drawn crop ends the Crop tool; adjusting one by its handles keeps it, so the next edge can follow.
  private applyCrop({ x, y, w, h }: Rect, keepTool = false): void {
    const whole = x === 0 && y === 0 && w === this.image.width && h === this.image.height;
    this.commit(() => { this.state!.crop = whole ? null : { x, y, w, h }; });
    if (!keepTool) this.setTool('select');
    const crop = cropOf(this.state!, this.image);
    const hidden = this.state!.marks.filter((mark) => !markVisible(mark, crop)).length;
    if (hidden) new Notice(this.t.hiddenMarks(hidden));
  }

  private render(): void {
    if (!this.state || this.frame) return;
    const win = this.canvas.ownerDocument.defaultView ?? window;
    this.frame = win.requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private paint(): void {
    if (!this.state || !this.opened || !this.ctx) return;
    const view = this.view();
    if (this.canvas.width !== view.w || this.canvas.height !== view.h) {
      this.canvas.width = view.w;
      this.canvas.height = view.h;
    }
    const cropping = this.tool === 'crop';
    drawShot(this.ctx, this.image, this.state, this.host.style(), {
      view, showHidden: cropping, draft: cropping ? null : this.draft, selected: this.selected,
    });
    if (cropping) drawCropFrame(this.ctx, view, this.cropDraft ?? cropOf(this.state, this.image), this.unit());
  }

  private async save(): Promise<void> {
    if (!this.state || !this.shot || this.saving) return;
    this.saving = true;
    this.updateControls();
    this.status.setText(this.t.saving);
    try {
      await this.host.save(this.file, this.shot, this.state, !this.isDirty());
      this.dismiss();
    } catch (error) {
      console.error('Editable Screenshots: the screenshot could not be saved', error);
      this.status.setText(this.t.saveFailedStatus);
      new Notice(this.t.saveFailed);
    } finally {
      this.saving = false;
      if (this.opened) this.updateControls();
    }
  }

  // Escape and a click beside the dialog land here: first leave the tool, then ask before discarding.
  override close(): void {
    if (this.closing || !this.state) {
      super.close();
      return;
    }
    if (this.drag) {
      this.onPointerCancel();
      return;
    }
    if (this.tool !== 'select') {
      this.setTool('select');
      return;
    }
    if (this.isDirty() && !this.discardArmed) {
      this.discardArmed = true;
      this.status.setText(this.t.unsaved(shortcutLabel(this.t, saveCode)));
      return;
    }
    super.close();
  }

  dismiss(): void {
    this.closing = true;
    this.close();
  }

  override onClose(): void {
    this.opened = false;
    if (this.frame) (this.canvas.ownerDocument.defaultView ?? window).cancelAnimationFrame(this.frame);
    this.shot?.image.close();
    this.contentEl.empty();
    this.host.onClosed();
  }
}
