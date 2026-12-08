// The Screenshot editor: a modal with tool buttons, the image and a one-line hint for the current tool.
import { App, Modal, Notice, setIcon, type TFile } from 'obsidian';
import { strings, type Strings } from './i18n';
import {
  arrowSteps, isMod, hasOtherModifier, deleteKeys, saveCode, shortcutLabel, toolKeys, tools, undoCode, type ToolId,
} from './keys';
import {
  clampRect, cropOf, fullCrop, hitMark, markVisible, moveMark, placedMark, rectBetween, resizeMark, roundMark, shotUnit,
  stepNumbers,
  type Annotations, type Mark, type Point, type Rect,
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
  | { kind: 'draw'; start: Point };

type Shape = Mark | ({ type: 'crop' } & Rect);

export class ScreenshotEditor extends Modal {
  private readonly t: Strings = strings();
  private tool: ToolId = 'select';
  private history: string[] = [];
  private selected: Mark | null = null;
  private drag: Drag | null = null;
  /** The mark being moved or resized from the keyboard: a run of arrow keys on it is undone in one step. */
  private nudged: Mark | null = null;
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
    button(actions, t.cancel, {}).addEventListener('click', () => this.dismiss());
    this.saveButton = button(actions, t.save, { keys: shortcutLabel(t, saveCode), cls: 'mod-cta' });
    this.saveButton.addEventListener('click', () => void this.save());

    this.stage = contentEl.createDiv({ cls: 'editable-screenshots-stage', attr: { tabindex: '0' } });
    this.canvas = this.stage.createEl('canvas', { attr: { role: 'img', 'aria-label': t.imageLabel(this.file.name) } });
    this.status = contentEl.createDiv({ cls: 'editable-screenshots-status', attr: { 'aria-live': 'polite' } });

    this.modalEl.addEventListener('keydown', this.onKey);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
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
    this.nudged = null;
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
    const keys = tool.id === 'select' ? t.selectKeysHint : tool.id === 'crop' ? '' : t.placeKeysHint;
    this.status.setText(`${tool.label(t)}: ${hint} ${keys}`.trim());
  }

  private updateControls(): void {
    this.undoButton.disabled = !this.history.length;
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
    this.nudged = null;
    this.history.push(JSON.stringify(this.state));
    change();
    this.changed();
  }

  private changed(): void {
    this.discardArmed = false;
    this.updateControls();
    this.showHint();
    this.render();
  }

  private undo(): void {
    if (!this.state || !this.history.length) return;
    this.state = JSON.parse(this.history.pop()!) as Annotations;
    this.selected = null;
    this.nudged = null;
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
      else if (event.code === saveCode && !event.shiftKey) void this.save();
      else return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.target === this.stage && this.onStageKey(event)) {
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

  // Marking without a pointer, while the image has focus. Returns whether the key was used.
  private onStageKey(event: KeyboardEvent): boolean {
    const { ctrlKey, metaKey, altKey, shiftKey } = event;
    if (ctrlKey || metaKey) return false;
    if (event.key === 'Tab' && !altKey) return this.selectNext(shiftKey ? -1 : 1);
    const step = arrowSteps[event.key];
    if (step && this.selected) {
      this.nudge(this.selected, step[0], step[1], altKey, shiftKey);
      return true;
    }
    if (event.key === ' ' && !altKey && !shiftKey) return this.place();
    return false;
  }

  // Tab and Shift+Tab walk through the visible marks in the order they were made; past the last one, focus leaves the image.
  private selectNext(direction: 1 | -1): boolean {
    const crop = cropOf(this.state!, this.image);
    const marks = this.state!.marks.filter((mark) => markVisible(mark, crop));
    const current = this.selected ? marks.indexOf(this.selected) : -1;
    const next = current === -1 ? (direction === 1 ? 0 : marks.length - 1) : current + direction;
    const mark = marks[next];
    this.selected = mark ?? null;
    this.nudged = null;
    this.render();
    if (!mark) {
      this.showHint();
      return false;
    }
    this.status.setText(this.t.markSelected(this.markLabel(mark), next + 1, marks.length));
    return true;
  }

  private nudge(mark: Mark, dx: number, dy: number, resize: boolean, far: boolean): void {
    if (mark.type === 'step' && resize) return;
    if (this.nudged !== mark) {
      this.history.push(JSON.stringify(this.state));
      this.nudged = mark;
    }
    const distance = (far ? 10 : 1) * this.unit();
    if (resize) resizeMark(mark, dx * distance, dy * distance, 4 * this.unit());
    else moveMark(mark, dx * distance, dy * distance);
    roundMark(mark);
    this.updateControls();
    this.render();
  }

  // Space places a mark of the current tool in the middle of the image and selects it, ready for the arrow keys.
  private place(): boolean {
    if (this.tool === 'select' || this.tool === 'crop') return false;
    const mark = placedMark(this.tool, cropOf(this.state!, this.image));
    this.commit(() => this.state!.marks.push(mark));
    this.selected = mark;
    this.render();
    this.status.setText(this.t.markPlaced(this.markLabel(mark)));
    return true;
  }

  private markLabel(mark: Mark): string {
    const label = tools.find(({ id }) => id === mark.type)!.label(this.t);
    return mark.type === 'step' ? `${label} ${stepNumbers(this.state!.marks).get(mark) ?? ''}`.trim() : label;
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.state || this.drag) return;
    this.nudged = null;
    this.stage.focus();
    const point = this.point(event);
    if (this.tool === 'select' || this.tool === 'step') {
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
    if (!drag) return;
    const point = this.point(event);
    if (drag.kind === 'move') {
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
    if (drag.kind === 'move') {
      if (drag.moved) {
        roundMark(drag.mark);
        this.history.push(drag.before);
        this.changed();
      }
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
      return;
    }
    if (shape.type === 'crop') this.applyCrop(shape);
    else this.commit(() => this.state!.marks.push(shape));
  };

  private onPointerCancel = (): void => {
    if (this.drag?.kind === 'move' && this.drag.moved) this.state = JSON.parse(this.drag.before) as Annotations;
    this.drag = null;
    this.draft = null;
    this.cropDraft = null;
    this.selected = null;
    this.render();
  };

  private shape(start: Point, end: Point): Shape {
    if (this.tool === 'arrow') {
      return { type: 'arrow', x1: Math.round(start.x), y1: Math.round(start.y), x2: Math.round(end.x), y2: Math.round(end.y) };
    }
    const rect = clampRect(rectBetween(start, end), this.image);
    if (this.tool === 'crop') return { type: 'crop', ...rect };
    return { type: this.tool === 'pixelate' ? 'pixelate' : 'highlight', ...rect };
  }

  private applyCrop({ x, y, w, h }: Rect): void {
    const whole = x === 0 && y === 0 && w === this.image.width && h === this.image.height;
    this.commit(() => { this.state!.crop = whole ? null : { x, y, w, h }; });
    this.setTool('select');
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
