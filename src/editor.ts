// The Screenshot editor: a modal with tool buttons, the image and a one-line hint for the current tool.
import { App, Menu, Modal, Notice, Setting, setIcon, setTooltip, type TFile } from 'obsidian';
import { AlignmentModal } from './alignmentModal';
import type { AnnotationLayout, PresetLibrary } from './annotationPresets';
import { PresetModal } from './presetModal';
import type { EditorPreferences } from './editorPreferences';
import { EditorToolbar } from './editorToolbar';
import { ComparisonControls } from './comparisonControls';
import { ComparisonChanged } from './comparisonSources';
import { CaptionDestinationChanged, CaptionInsertFailed, type Caption, type CaptionDestination } from './caption';
import type { InstructionFormat } from './instructions';
import type { DocumentationTemplate } from './documentationTemplates';
import { DocumentationModal } from './templateModal';
import { imageType } from './files';
import { MarginModal } from './marginModal';
import { MagnifierModal } from './magnifierModal';
import { defaultDimming, maxDimming, minDimming, spotlightIntensity } from './spotlight';
import { keepInside, newMagnifier, type Magnifier } from './magnifier';
import { LabelModal, type LabelSource } from './labelModal';
import { marginProblem, placeInMargin, usesMargin } from './margins';
import type { GuideEdit, GuideMove, StepSuggestion } from './guide';
import { StepNumberModal } from './stepNumberModal';
import { insertionNumber, type StepInsertion } from './stepOrder';
import { GuideControls } from './guideReview';
import { strings, type Strings } from './i18n';
import { lineStyleOf, sameLineStyle, type LineStyle, type LineTool } from './lineStyle';
import { MarkColoursModal } from './markColours';
import type { MarkClipboard } from './markClipboard';
import { clippedItems, fitSelection, moveSelection } from './markSelection';
import {
  arrowSteps, isInputTarget, isMenuKey, isMod, hasOtherModifier, deleteKeys, redoCode, saveCode,
  selectAllCode, shortcutLabel, toolKeys, tools, undoCode, type ToolId,
} from './keys';
import {
  canvasOf, clampRect, cropOf, dragHandle, fullCrop, handleAt, hitMark, hitTextArea, markBounds, markHandles, markVisible,
  pixelationArea,
  placedMark, rectBetween, rectHandles, resizeMark, resizeRect, roundMark, shotUnit, stepNumbers,
  type Annotations, type Handle, type Item, type LineMark, type Mark, type Point, type Rect, type StepMark, type StyledMark, type TextArea,
} from './marks';
import { clipboardImage, CurrentScreenshot, readReplacementFile, redactionOutsideCrop, type ReplacementFile } from './replacement';
import { ReplacementPicker } from './replacementPicker';
import { PasteDestinationChanged, takePastedImage } from './draft';
import type { ScreenshotUsage } from './embeds';
import { editScopes, EmbedChanged, type EditScope } from './editScope';
import { ScopeModal } from './usage';
import { FramePicker } from './framePicker';
import { drawCropFrame, drawLineMark, drawShot, drawStep, selectionPixels, type MarkStyle } from './render';
import type { Pixels } from './ocr/prepare';
import { EditSession, type Gesture } from './editSession';
import { clampInterval, defaultInterval, maxInterval, minInterval } from './sequence';
import { hasNewRedactions, StoreError, type EditedFrame, type EditedScreenshot, type LoadedScreenshot, type Shot } from './store/store';
import type { Pixelation } from './settings';
import {
  paletteEntry, sameStepStyle, stepPalette, stepRadii, stepSizes, stepStyleOf, type PaletteId, type StepColours, type StepSize,
  type StepStyle,
} from './stepStyle';

/** A still Screenshot embedded in the note, with the Fingerprint of the image the note shows. */
export interface NoteImage {
  file: TFile;
  fingerprint: string;
}

/** The Note images of one note the Add Frame picker draws from; `items` may be empty. */
export interface NoteImageGroup {
  note: TFile;
  items: NoteImage[];
}

// The longest side of a Frame's thumbnail in the filmstrip, in CSS pixels.
const thumbnailSize = 96;

export interface EditorHost {
  readonly name: string;
  readonly comparisonSources?: readonly string[];
  readonly draft: boolean;
  readonly guide?: GuideEdit;
  readonly initialAction?: 'replace' | 'frame' | 'instructions' | 'caption' | 'extract';
  readonly sourcePath?: string;
  extract(pixels: Pixels, signal: AbortSignal): Promise<string>;
  readonly instructionFormat?: InstructionFormat;
  readonly templates?: readonly DocumentationTemplate[];
  readonly caption?: CaptionDestination;
  suggestStep?: () => Promise<StepSuggestion | null>;
  readonly preferences: EditorPreferences;
  readonly markClipboard: MarkClipboard;
  readonly presets: PresetLibrary;
  load(): Promise<LoadedScreenshot>;
  save(edited: EditedScreenshot, unchanged: boolean, scope: EditScope, caption?: Caption): Promise<void>;
  /** The Note images to offer, by note; no group at all means the Screenshot is in no note. */
  noteImages(): Promise<NoteImageGroup[]>;
  /** Other Screenshot files in the vault, without their Originals or editing records. */
  replacementImages?: () => TFile[];
  /** A pasted draft has no file or embeds yet. */
  usage?: () => ScreenshotUsage;
  /** A new Frame made from a Note image, with its marks still editable where its Original allows. */
  noteFrame(image: NoteImage): Promise<Shot>;
  /** A new Frame from image bytes, such as a pasted image. Throws a StoreError for an animated or unreadable one. */
  frameFromBytes(bytes: ArrayBuffer, type: string): Promise<Shot>;
  /** A copy of a Frame that saving gives an Original of its own. */
  copyFrame(shot: Shot): Shot;
  style(): MarkStyle;
  /** The Default step style. */
  stepStyle(): StepStyle;
  setStepStyle(style: StepStyle): Promise<void>;
  lineStyle(tool: LineTool): LineStyle;
  setLineStyle(tool: LineTool, style: LineStyle): Promise<void>;
  /** How pixelation is kept: burned into the Original on save, or only in the Screenshot. */
  pixelation(): Pixelation;
  /** Image text recognition is on, so Text areas can be drawn and are shown (ADR 0012). */
  textAreas(): boolean;
  /** Text-area-only recognition is on, so a Screenshot without Text areas gets no Recognized text (ADR 0018). */
  textAreasOnly(): boolean;
  onClosed(): void;
}

type Drag =
  | { kind: 'move'; mark: Item; last: Point; gesture: Gesture; burned: boolean; moved: boolean }
  | { kind: 'resize'; mark: Item; handle: Handle; gesture: Gesture; burned: boolean; moved: boolean }
  | { kind: 'crop'; handle: Handle; from: Rect }
  | { kind: 'draw'; start: Point };

// The pointer shape over a handle or a mark that can be dragged, as the stage's data-hover attribute.
const handleCursors: Record<Handle, string> = {
  nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw', n: 'ns', s: 'ns', e: 'ew', w: 'ew', start: 'move', end: 'move',
};

type Shape = Item | ({ type: 'crop' } & Rect) | ({ type: 'extract' } & Rect);
type StyleTool = StyledMark['type'];

function isLineTool(tool: ToolId): tool is LineTool {
  return tool === 'highlight' || tool === 'arrow';
}

function isStyledMark(mark: Item | null): mark is StyledMark {
  return mark?.type === 'step' || mark?.type === 'highlight' || mark?.type === 'arrow' || mark?.type === 'redact';
}

function hasStyleOptions(mark: Item | null): boolean {
  return mark?.type === 'label' || mark?.type === 'magnifier' || mark?.type === 'spotlight' || isStyledMark(mark);
}

function isStyleTool(tool: ToolId): tool is StyleTool {
  return tool === 'step' || tool === 'redact' || isLineTool(tool);
}

type UnsavedChoice = 'save' | 'discard';
interface UnsavedOptions {
  title: string;
  body: string;
  discard: string;
  save?: string;
  warning?: string;
}

// Asks before the editor closes with unsaved changes. Escape, a click beside it or Keep editing returns to the editor.
class UnsavedModal extends Modal {
  private answer: UnsavedChoice | null = null;

  constructor(app: App, private readonly t: Strings,
    private readonly options: UnsavedOptions,
    private readonly done: (choice: UnsavedChoice | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    const { title, body, discard, save, warning } = this.options;
    this.modalEl.addClass('es-unsaved');
    this.titleEl.setText(title);
    this.contentEl.createEl('p', { text: body });
    if (warning) this.contentEl.createEl('p', { text: warning, cls: 'es-browser-finding' });
    let focus: HTMLButtonElement;
    const actions = new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(discard).setDestructive().onClick(() => this.finish('discard')))
      .addButton((button) => {
        focus = button.setButtonText(t.unsavedKeep).onClick(() => this.finish(null)).buttonEl;
      });
    if (save) actions.addButton((button) => {
      const insert = button.setButtonText(save).setCta().onClick(() => this.finish('save'));
      if (!warning) focus = insert.buttonEl;
    });
    // Enter must never discard text, including when a preview omits hidden steps.
    window.setTimeout(() => focus.focus(), 0);
  }

  private finish(choice: UnsavedChoice | null): void {
    this.answer = choice;
    this.close();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}

export class ScreenshotEditor extends Modal {
  private readonly view: EditorView;

  constructor(app: App, host: EditorHost) {
    super(app);
    this.view = new EditorView(app, host, {
      rootEl: this.modalEl, titleEl: this.titleEl, contentEl: this.contentEl, close: () => super.close(),
    });
  }

  override onOpen(): void {
    this.modalEl.addClass('editable-screenshots-modal');
    this.view.mount();
  }

  refreshUsage(): void { this.view.refreshUsage(); }
  sourceChanged(path: string): void { this.view.sourceChanged(path); }
  onEscapeKey(event: KeyboardEvent): void { this.view.onEscapeKey(event); }
  override close(): void { this.view.close(); }
  dismiss(): void { this.view.dismiss(); }
  override onClose(): void { this.view.dispose(); }
}

interface EditorSurface {
  rootEl: HTMLElement;
  titleEl: HTMLElement;
  contentEl: HTMLElement;
  close(): void;
}

/** The modal and a future tab can host the same canvas, commands, history and save flow. */
export class EditorView {
  private readonly t: Strings = strings();
  private tool: ToolId = 'select';
  /** The Frames, their marks and the Undo history; null until the Screenshot is loaded. */
  private session: EditSession | null = null;
  private guideControls?: GuideControls;
  private guideMove: GuideMove = 0;
  private selection: Item[] = [];
  private drag: Drag | null = null;
  /** One slider drag or a run of arrow keys on the same selection is undone in one step. */
  private adjustment: Gesture | null = null;
  private draft: Item | null = null;
  private cropDraft: Rect | null = null;
  /** The pixelation areas already burned into the Original: moving or deleting one leaves the area coarse. */
  private burned = new Set<string>();
  private opened = false;
  private saving = false;
  private readingImage = false;
  private addingNoteFrames = false;
  private framePicker: FramePicker | null = null;
  private replacementPicker?: ReplacementPicker;
  private stepNumberModal?: StepNumberModal;
  private marginModal?: MarginModal;
  private labelModal?: LabelModal;
  private magnifierModal?: MagnifierModal;
  private insertion?: StepInsertion;
  private alignment?: AlignmentModal;
  private presetModal?: PresetModal;
  private documentation?: DocumentationModal;
  private scopePrompt: ScopeModal | null = null;
  private unsavedPrompt: UnsavedModal | null = null;
  private frame = 0;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar!: EditorToolbar;
  private styleDots = new Map<StyleTool, HTMLSpanElement>();
  private redactionFill = '#000000';
  private initialDimming = defaultDimming;
  private spotlightBar!: HTMLDivElement;
  private dimming!: HTMLInputElement;
  private dimmingValue!: HTMLSpanElement;
  private stage!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private status!: HTMLDivElement;
  private noTextAreaWarning!: HTMLDivElement;
  private noTextAreaText!: HTMLSpanElement;
  private title!: HTMLSpanElement;
  private unsavedBadge!: HTMLSpanElement;
  private filmstrip!: HTMLDivElement;
  private comparisonControls?: ComparisonControls;
  private replaceButton!: HTMLButtonElement;
  private preview!: HTMLDivElement;
  private previewText!: HTMLSpanElement;
  private reviewLabel!: HTMLSpanElement;
  private clipping!: HTMLDivElement;
  private clippedText!: HTMLSpanElement;
  private fitButton!: HTMLButtonElement;
  private selectPasted!: HTMLButtonElement;
  private review!: HTMLLabelElement;
  private reviewed!: HTMLInputElement;
  private intervalSetting!: HTMLLabelElement;
  private intervalInput!: HTMLInputElement;
  /** The Frame being dragged to a new place in the filmstrip. */
  private dragged: number | null = null;

  constructor(private readonly app: App, private readonly host: EditorHost, private readonly surface: EditorSurface) {}

  mount(): void {
    const { t } = this;
    const { titleEl, contentEl, rootEl } = this.surface;
    this.opened = true;
    this.title = titleEl.createSpan({ text: t.editorTitle(this.host.name) });
    this.unsavedBadge = titleEl.createSpan({ cls: 'editable-screenshots-unsaved', text: t.unsavedBadge });
    if (this.host.guide) {
      this.guideControls = new GuideControls(contentEl, t, this.host.guide.item, 'editing', (action) => {
        if (!this.state || this.drag || this.addingNoteFrames || this.readingImage || this.saving) return;
        if (action === 'saveNext') void this.save(1);
        else this.leave(action === 'previous' ? -1 : 1, action === 'skip');
      });
    }
    this.toolbar = new EditorToolbar(contentEl, t, this.host.preferences, this.tools(), {
      choose: (id) => this.chooseTool(id),
      setupTool: (id, element) => {
        if (isStyleTool(id)) this.setUpStyleButton(id, element);
      },
      style: () => {
        if (hasStyleOptions(this.single)) return this.selectionMenu();
        return isStyleTool(this.tool) ? this.defaultStyleMenu(this.tool) : null;
      },
      selectAll: () => this.selectAll(),
      margins: () => this.openMargins(),
      stepNumbering: () => this.openStepNumbering(),
      showSteps: () => this.openSteps(),
      extraction: {
        read: (area, preview, signal) =>
          this.host.extract(selectionPixels(this.image, this.state!, this.host.style(), this.firstStep(), area, preview), signal),
        label: (extracted) => this.openLabel({ extracted }),
      },
      instructions: {
        destination: this.host.caption,
        format: this.host.initialAction === 'caption' ? 'caption' : this.host.instructionFormat,
        read: () => ({
          steps: this.session?.instructionSteps() ?? [], current: this.current, frames: this.frames.length, selected: this.single,
        }),
        writtenSteps: () => this.session?.writtenSteps() ?? [],
        draftChanged: () => this.updateSaveState(),
        select: (step) => { if (this.single !== step) this.selectStep(step); },
        save: (caption) => void this.save(0, caption),
        template: (prefix, instructions) => this.previewGuide(prefix, instructions),
      },
      steps: {
        select: (step) => this.selectStep(step),
        move: (step, target) => this.moveStep(step, target),
        insert: (position) => this.startInsertion(position),
      },
      canPasteMarks: () => this.host.markClipboard.available,
      pasteMarks: () => this.pasteMarks(),
      reuse: (layout) => this.reuse(layout),
      hasPresets: () => this.host.presets.list().length > 0,
      openPresets: (mode) => this.openPresets(mode),
      duplicate: () => this.duplicateSelected(),
      remove: () => { this.deleteSelected(); this.stage.focus(); },
      resetCrop: () => { this.applyCrop(fullCrop(this.image)); this.stage.focus(); },
      undo: () => this.undo(),
      redo: () => this.redo(),
      cancel: () => this.close(),
      save: () => void this.save(),
    });
    this.stage = this.toolbar.stage;
    this.canvas = this.stage.createEl('canvas', { attr: { role: 'img', 'aria-label': t.imageLabel(this.host.name) } });
    this.createSpotlightControls(contentEl);
    this.clipping = contentEl.createDiv({ cls: 'editable-screenshots-clipping' });
    const warning = this.clipping.createDiv({ cls: 'editable-screenshots-warning' });
    setIcon(warning.createSpan({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
    this.clippedText = warning.createSpan({ attr: { role: 'status' } });
    this.fitButton = this.clipping.createEl('button', { text: t.fitSelection, attr: { type: 'button' } });
    this.fitButton.addEventListener('click', () => this.fitSelected());
    this.selectPasted = this.clipping.createEl('button', { text: t.selectPasted, attr: { type: 'button' } });
    this.selectPasted.addEventListener('click', () => {
      if (!this.session || this.drag) return;
      this.selection = this.session.pastedItems;
      this.setTool('select');
      this.stage.focus();
    });
    this.clipping.hide();
    this.createReview(contentEl);
    this.createFilmstrip(contentEl);
    this.noTextAreaWarning = contentEl.createDiv({ cls: 'editable-screenshots-warning editable-screenshots-editor-warning' });
    setIcon(this.noTextAreaWarning.createSpan({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
    this.noTextAreaText = this.noTextAreaWarning.createSpan();
    this.noTextAreaWarning.hide();
    const footer = contentEl.createDiv({ cls: 'editable-screenshots-footer' });
    this.status = footer.createDiv({ cls: 'editable-screenshots-status', attr: { 'aria-live': 'polite' } });
    if (this.host.usage) this.toolbar.addUsage(footer, this.host.usage);
    rootEl.addEventListener('copy', this.onCopy);
    rootEl.addEventListener('paste', this.onPaste);
    rootEl.addEventListener('keydown', this.onKey);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerleave', () => { delete this.stage.dataset.hover; });
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('dblclick', (event) => {
      if (!this.state || this.tool !== 'select' || this.drag) return;
      const mark = this.hit(this.point(event));
      if (mark?.type === 'label') this.openLabel({ previous: mark });
      if (mark?.type === 'magnifier') this.openMagnifier(mark);
      if (mark?.type === 'spotlight') this.dimming.focus();
    });
    this.status.setText(t.loading);
    this.updateControls();
    void this.start();
  }

  refreshUsage(): void {
    this.toolbar.usage?.refresh();
    this.updateRedactionWarning();
  }

  private async start(): Promise<void> {
    let shots: LoadedScreenshot;
    try {
      shots = await this.host.load();
    } catch (error) {
      console.error('Editable Screenshots: the image could not be loaded', error);
      if (error instanceof StoreError && error.kind === 'animated') new Notice(this.t.animatedRefused);
      else new Notice(error instanceof StoreError && error.kind === 'unsupported' ? this.t.unsupportedFormat : this.t.openFailed);
      this.dismiss();
      return;
    }
    if (!this.opened || !shots.frames.length) {
      for (const frame of shots.frames) frame.image.close();
      if (!shots.frames.length) this.dismiss();
      return;
    }
    this.session = new EditSession(shots, (shot) => this.host.copyFrame(shot));
    if (shots.comparison) {
      this.title.setText(`${this.t.comparisonEdit} · ${this.host.name}`);
      const row = this.filmstrip.parentElement!;
      row.querySelector<HTMLElement>('.editable-screenshots-add-frame')?.hide();
      this.filmstrip.setAttribute('aria-label', this.t.comparisonEdit);
      this.comparisonControls = new ComparisonControls(row, this.session, this.t,
        () => this.updateControls(), this.app, () => this.host.style(), this.host.comparisonSources);
      this.toolbar.addComparisonPreview(() => this.comparisonControls?.showPreview());
    }
    // A hidden Originals folder may keep the sequence record out of the command palette's file index.
    if (this.host.initialAction === 'replace' && !this.session.canReplace) {
      new Notice(this.t.replaceStillOnly);
      this.dismiss();
      return;
    }
    this.ctx = this.canvas.getContext('2d');
    this.showFrame(0);
    const ready = this.host.preferences.drawingTool(this.host.textAreas());
    this.setTool(this.state?.marks.length ? 'select' : ready);
    this.updateControls();
    this.stage.focus();
    if ((this.host.guide?.replace || this.host.initialAction === 'replace') && this.session.canReplace) this.replaceButton.click();
    else if (this.host.initialAction === 'frame') this.chooseFrameSource();
    else if (this.host.initialAction === 'extract') this.setTool('extract');
    else if (this.host.initialAction === 'instructions' || this.host.initialAction === 'caption') this.toolbar.toggleInstructions();
  }

  sourceChanged(path: string): void {
    if (!this.opened || path !== this.host.sourcePath) return;
    this.toolbar.extraction.sourceChanged();
    if (this.tool === 'extract') this.render();
  }

  // The persistent Text area tool only while indexing is enabled. Extract text is always available.
  private tools(): typeof tools {
    const configured = this.host.preferences.tools;
    return this.host.textAreas() ? configured : configured.filter(({ id }) => id !== 'text');
  }

  // The Text areas the editor shows and lets the user pick: none while recognition is off, though they are kept.
  private textAreas(): TextArea[] {
    return this.host.textAreas() ? this.state!.textAreas : [];
  }

  // The mark or Text area at a point, Text areas first because they are drawn on top.
  private hit(point: Point): Item | null {
    const crop = cropOf(this.state!, this.image);
    const unit = this.unit();
    const margins = this.state!.margins;
    const outside = margins && (point.x < crop.x || point.x > crop.x + crop.w || point.y < crop.y || point.y > crop.y + crop.h);
    const areas = outside ? [] : this.textAreas().filter((area) => markVisible(area, crop));
    const marks = this.state!.marks.filter((mark) => (!outside || usesMargin(mark)) && markVisible(mark, crop, margins));
    return hitTextArea(areas, point, unit) ?? hitMark(marks, point, unit);
  }

  /** Every Frame in order, a plain Screenshot's single one included. */
  private get frames(): readonly EditedFrame[] {
    return this.session?.frames ?? [];
  }

  private get current(): number {
    return this.session?.current ?? 0;
  }

  private get interval(): number {
    return this.session?.interval ?? defaultInterval;
  }

  /** The current Frame's crop, marks and Text areas, changed in place. */
  private get state(): Annotations | null {
    return this.session?.frame.state ?? null;
  }

  private get image(): ImageBitmap {
    return this.session!.frame.shot.image;
  }

  private view(): Rect {
    return this.tool === 'crop' ? fullCrop(this.image) : canvasOf(this.state!, this.image);
  }

  private unit(): number {
    return shotUnit(cropOf(this.state!, this.image).w);
  }

  private updateSaveState(): void {
    const pending = this.toolbar.instructions.hasDraft;
    this.unsavedBadge.toggle(pending || this.imageChanged());
    this.toolbar.setPendingText(pending);
  }

  private imageChanged(): boolean {
    // Saving a new capture creates the attachment even when the user placed no marks.
    return this.session !== null && (this.host.draft || this.session.dirty);
  }

  // Makes a Frame the one being edited, and draws everything again. Undo history and unsaved changes span every Frame.
  private showFrame(index: number): void {
    this.settle();
    if (this.tool === 'extract') this.toolbar.extraction.reset();
    this.session!.show(index);
    const { shot } = this.session!.frame;
    this.burned = new Set(shot.burnedAreas ? shot.burnedAreas.split(';') : []);
    this.selection = [];
    this.drag = null;
    this.draft = null;
    this.cropDraft = null;
    if (this.insertion) this.setTool('select');
    this.updateFilmstrip();
    this.updateControls();
    this.showHint();
    this.render();
  }

  // The number of the current Frame's first Step marker: numbering continues across Frames.
  private firstStep(): number {
    return this.session?.firstStep() ?? 1;
  }

  private openSteps(editNumber = false): void {
    if (!this.state || this.drag || this.saving) return;
    const crop = cropOf(this.state, this.image);
    const step = this.single?.type === 'step' ? this.single
      : this.state.marks.find((mark) => mark.type === 'step' && markVisible(mark, crop, this.state!.margins));
    this.toolbar.showSteps();
    this.selection = step ? [step] : [];
    this.setTool('select');
    this.toolbar.steps.focus(editNumber);
  }

  private selectStep(step: StepMark): void {
    if (!this.state?.marks.includes(step) || this.drag || this.saving) return;
    this.selection = [step];
    this.setTool('select');
  }

  private describeStep(step: StepMark): void {
    if (!this.state?.marks.includes(step) || this.drag || this.saving) return;
    this.toolbar.usage?.close();
    if (!this.toolbar.instructions.open) this.toolbar.toggleInstructions();
    this.toolbar.instructions.focusStep(step, true);
  }

  private moveStep(step: StepMark, target: StepMark): void {
    if (!this.session || this.drag || this.saving) return;
    this.settle();
    if (!this.session.orderSteps({ move: step, to: target })) return;
    this.selectStep(step);
    this.changed();
    this.status.setText(this.t.stepMoved(stepNumbers(this.state!.marks, this.firstStep()).get(step)!));
  }

  private startInsertion(position: StepInsertion): void {
    if (!this.state?.marks.includes(position.anchor) || this.drag || this.saving) return;
    this.selection = [];
    this.setTool('step', false, position);
    this.stage.focus();
  }

  private insertStep(mark: StepMark): void {
    if (!this.session || !this.insertion) return;
    this.position([mark]);
    const inserted = this.session.orderSteps({ insert: mark, ...this.insertion });
    this.setTool('select');
    if (!inserted) return;
    this.selection = [mark];
    this.changed();
    this.status.setText(this.t.markPlaced(this.markLabel(mark)));
    this.toolbar.instructions.focusStep(mark);
  }

  private get outputType(): string {
    return this.session?.comparison ? 'image/png' : this.frames.length > 1 ? 'image/webp' : imageType(this.host.name);
  }

  private openMargins(): void {
    const session = this.session;
    if (!session || this.marginModal || this.drag || this.saving || this.readingImage || this.addingNoteFrames) return;
    this.settle();
    this.marginModal = new MarginModal(this.app, this.t, session.frame.state, this.image, this.host.style(),
      this.firstStep(), this.outputType, (margins) => {
        this.marginModal = undefined;
        if (!this.opened) return;
        if (margins !== undefined && session.setMargins(margins)) {
          this.selection = [];
          this.setTool('select');
          this.changed();
          const crop = cropOf(session.frame.state, this.image);
          if (session.frame.state.marks.some((mark) => usesMargin(mark) && !markVisible(mark, crop, margins ?? undefined))) {
            new Notice(this.t.hiddenMarginMarks);
          }
        }
        this.stage.focus();
      });
    this.marginModal.open();
  }

  private createSpotlightControls(parent: HTMLElement): void {
    const { t } = this;
    this.spotlightBar = parent.createDiv({ cls: 'editable-screenshots-spotlight' });
    const label = this.spotlightBar.createEl('label');
    setIcon(label.createSpan({ attr: { 'aria-hidden': 'true' } }), 'sun');
    label.createSpan({ text: t.spotlightDimming });
    const slider = label.createEl('input', { type: 'range', attr: {
      min: String(minDimming), max: String(maxDimming), step: '1', 'aria-label': t.spotlightDimming,
    } });
    this.dimming = slider;
    this.dimmingValue = label.createSpan({ attr: { 'aria-hidden': 'true' } });
    this.spotlightBar.createSpan({ text: t.spotlightWarning });
    this.spotlightBar.hide();
    slider.addEventListener('focus', () => this.settle());
    slider.addEventListener('input', () => {
      if (!this.state || !this.session || this.drag || this.saving) return;
      const intensity = Number(slider.value);
      const areas = this.state.marks.filter((mark) => mark.type === 'spotlight');
      if (areas.length) {
        this.adjustment ??= this.session.begin();
        for (const area of areas) area.intensity = intensity;
        this.updateControls();
      } else {
        this.initialDimming = intensity;
      }
      this.render();
    });
    slider.addEventListener('change', () => this.settle());
    slider.addEventListener('blur', () => this.settle());
  }

  private get intensity(): number {
    return (this.state && spotlightIntensity(this.state.marks)) ?? this.initialDimming;
  }

  private openMagnifier(mark: Magnifier): void {
    const state = this.state;
    if (!state || this.magnifierModal || this.drag || this.saving || this.readingImage || this.addingNoteFrames) return;
    this.settle();
    this.magnifierModal = new MagnifierModal(this.app, this.t, mark, state, this.image, this.host.style(), this.firstStep(), (next) => {
      this.magnifierModal = undefined;
      if (!this.opened || this.state !== state) return;
      this.stage.focus();
      if (!next || !state.marks.includes(mark)) return;
      const gesture = this.session!.begin();
      Object.assign(mark, next);
      if (!next.margin) delete mark.margin;
      if (gesture.end()) this.changed();
    });
    this.magnifierModal.open();
  }

  private openLabel(source: LabelSource = {}): void {
    const state = this.state;
    const { previous } = source;
    if (!state || this.labelModal || this.drag || this.saving || this.readingImage || this.addingNoteFrames) return;
    this.settle();
    this.labelModal = new LabelModal(this.app, this.t, {
      ...source, crop: cropOf(state, this.image), view: canvasOf(state, this.image),
      unit: this.unit(), font: this.host.style().font,
    }, (label) => {
      this.labelModal = undefined;
      if (!this.opened || this.state !== state) return;
      if (!label && source.extracted && !source.extracted.signal.aborted) {
        this.toolbar.extraction.focus();
        return;
      }
      this.stage.focus();
      if (!label) return;
      if (previous) {
        if (!state.marks.includes(previous)) return;
        const gesture = this.session!.begin();
        Object.assign(previous, label);
        this.position([previous]);
        if (gesture.end()) this.changed();
      } else {
        this.commit(() => this.add(label));
      }
      this.selection = [previous ?? label];
      this.setTool('select');
      this.status.setText(label.target ? this.t.labelLineHint : this.t.labelAdded);
    });
    this.labelModal.open();
  }

  private openStepNumbering(): void {
    const session = this.session;
    if (!session || this.stepNumberModal || this.drag || this.saving || this.readingImage || this.addingNoteFrames) return;
    this.settle();
    this.stepNumberModal = new StepNumberModal(this.app, this.t, session.startingNumber, this.host.suggestStep, (value) => {
      this.stepNumberModal = undefined;
      if (!this.opened) return;
      if (value !== undefined && value !== session.startingNumber) {
        session.setStartingNumber(value);
        this.changed();
      }
      this.stage.focus();
    });
    this.stepNumberModal.open();
  }

  private chooseTool(id: ToolId): void {
    this.setTool(id, true);
    this.stage.focus();
  }

  private setTool(id: ToolId, remember = false, insertion?: StepInsertion): void {
    this.tool = id;
    this.insertion = insertion;
    this.settle();
    this.draft = null;
    this.cropDraft = null;
    if (id !== 'select' && (id !== 'step' || !this.single)) this.selection = [];
    this.toolbar.setActive(id, remember);
    this.stage.dataset.tool = id;
    this.showHint();
    this.render();
  }

  private showHint(): void {
    if (!this.state) return;
    const { t } = this;
    if (this.insertion) {
      const number = insertionNumber(this.state, this.image, this.firstStep(), this.insertion);
      if (number !== undefined) {
        this.status.setText(t.insertStepHint(number));
        return;
      }
      this.insertion = undefined;
    }
    if (this.tool === 'select' && !this.selection.length && this.session?.preview?.confirmed(this.state) === false) {
      this.status.setText(t.reviewRequired);
      return;
    }
    const tool = this.host.preferences.tools.find(({ id }) => id === this.tool)!;
    let hint = tool.id === 'step' ? t.toolStepHint(this.firstStep() + stepNumbers(this.state.marks).size) : tool.hint(t);
    if (tool.id === 'select') hint += ` ${t.selectKeysHint}`;
    else if (tool.id !== 'crop' && tool.id !== 'extract') hint += ` ${t.placeKeysHint}`;
    if (tool.id === 'pixelate') hint += ` ${this.host.pixelation() === 'secure' ? t.pixelateSecureHint : t.pixelateReversibleHint}`;
    const frame = this.frames.length > 1 ? `${this.viewLabel(this.current)} · ` : '';
    if (this.single?.type === 'magnifier') {
      this.status.setText(frame + t.magnifierHint);
      return;
    }
    if (this.tool === 'select' && this.single?.type === 'spotlight') {
      this.status.setText(frame + t.spotlightSelected);
      return;
    }
    if (this.selection.length > 1) {
      const key = this.host.preferences.duplicateShortcut;
      this.status.setText(frame + t.selectionHint(this.selection.length, key ? shortcutLabel(t, key) : t.duplicateMarks));
      return;
    }
    const keys = toolKeys(t, tool);
    this.status.setText(`${frame}${tool.label(t)}${keys ? ` (${keys})` : ''}: ${hint}`);
  }

  private updateRedactionWarning(): void {
    const pending = this.session && hasNewRedactions(this.frames, this.session.hasReplacement);
    const count = this.toolbar.usage ? ` · ${this.toolbar.usage.summary}` : '';
    this.toolbar.showRedactionWarning(pending ? this.t.redactPending + count : '');
  }

  private updateControls(): void {
    this.toolbar.undo.disabled = !this.session?.canUndo && !this.adjustment;
    this.toolbar.redo.disabled = !this.session?.canRedo || Boolean(this.adjustment);
    this.replaceButton.toggle(Boolean(this.session?.canReplace));
    const review = this.session?.preview;
    this.preview.toggle(Boolean(review));
    if (review) {
      const replacing = this.session!.replacing;
      this.previewText.toggle(replacing);
      this.reviewLabel.setText(replacing ? this.t.reviewRedactions : this.t.pastedRedactions);
    }
    const confirmed = review?.confirmed(this.session!.frame.state);
    this.review.toggle(confirmed != null);
    this.reviewed.checked = confirmed === true;
    this.toolbar.save.disabled = !this.state || this.saving || this.addingNoteFrames || this.readingImage;
    this.updateSaveState();
    this.updateRedactionWarning();
    this.showTextAreaWarning();
  }

  // With Text-area-only recognition, says while the Screenshot, or the current Frame, has no Text areas (ADR 0018).
  private showTextAreaWarning(): void {
    const missing = Boolean(this.state) && this.host.textAreasOnly() && !this.state!.textAreas.length;
    if (missing) {
      const text = this.frames.length > 1 ? this.t.noTextAreaInFrameWarning : this.t.noTextAreaWarning;
      this.noTextAreaText.setText(text);
    }
    this.noTextAreaWarning.toggle(missing);
  }

  private point(event: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    const view = this.view();
    const x = view.x + (event.clientX - rect.left) * (view.w / rect.width);
    const y = view.y + (event.clientY - rect.top) * (view.h / rect.height);
    const bounds = this.drag?.kind === 'resize'
      ? this.drag.mark.type === 'magnifier' ? cropOf(this.state!, this.image) : this.selectionView()
      : view;
    return { x: Math.min(Math.max(x, bounds.x), bounds.x + bounds.w), y: Math.min(Math.max(y, bounds.y), bounds.y + bounds.h) };
  }

  private commit(change: () => void): void {
    this.settle();
    this.session!.change(change);
    this.changed();
  }

  // Finish a keyboard or slider adjustment as one Undo step.
  private settle(): void {
    const adjustment = this.adjustment;
    this.adjustment = null;
    if (!adjustment) return;
    if (adjustment.end()) this.updateFilmstrip();
    this.updateControls();
  }

  private changed(): void {
    if (this.tool === 'extract') this.toolbar.extraction.reset();
    this.updateFilmstrip();
    this.updateControls();
    this.showHint();
    this.render();
  }

  private undo(): void {
    if (!this.session) return;
    this.settle();
    if (this.session.undo()) this.showFrame(this.session.current);
  }

  private redo(): void {
    if (!this.session) return;
    this.settle();
    if (this.session.redo()) this.showFrame(this.session.current);
  }

  // Only a single selected item has resize handles and a style menu.
  private get single(): Item | null {
    return this.selection.length === 1 ? this.selection[0]! : null;
  }

  private selectAll(): void {
    if (!this.state || this.drag) return;
    const crop = cropOf(this.state, this.image);
    // Text recognition areas are editor guides. Only include one when explicitly picked.
    this.selection = this.state.marks.filter((mark) => markVisible(mark, crop, this.state!.margins));
    this.setTool('select');
    this.stage.focus();
  }

  private duplicateSelected(): void {
    if (!this.session || this.drag || !this.selection.length) return;
    this.settle();
    this.selection = this.session.duplicate(this.selection, this.selectionView());
    this.position(this.selection);
    this.changed();
    this.setTool('select');
    this.stage.focus();
  }

  private fitSelected(): void {
    if (!this.session || this.drag || !this.selection.length) return;
    this.settle();
    const gesture = this.session.begin();
    fitSelection(this.selection, this.selectionView(), this.unit(), cropOf(this.state!, this.image));
    this.position(this.selection);
    if (gesture.end()) this.changed();
    this.stage.focus();
  }

  private deleteSelected(): void {
    const state = this.state;
    if (!state || this.drag || !this.selection.length) return;
    const burned = this.hasBurnedPixelation();
    const selected = new Set(this.selection);
    this.commit(() => {
      state.marks = state.marks.filter((mark) => !selected.has(mark));
      state.textAreas = state.textAreas.filter((area) => !selected.has(area));
      this.selection = [];
    });
    if (burned) this.status.setText(this.t.burnedAreaStays);
  }

  private hasBurnedPixelation(): boolean {
    return this.selection.some((mark) => mark.type === 'pixelate' && this.burned.has(pixelationArea(mark)));
  }

  private onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || !this.state || this.drag || this.labelModal || this.magnifierModal) return;
    if (event.target === this.dimming) {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        this.stage.focus();
        return;
      }
      if (!isMod(event)) return;
    } else if (isInputTarget(event.target)) {
      // A save shortcut in a written draft opens the same choices as the toolbar.
      if (isMod(event) && !event.altKey && !event.shiftKey && this.toolbar.instructions.root.contains(event.target as Node)
        && this.toolbar.instructions.hasDraft && (event.code === saveCode || (this.guideControls && event.key === 'Enter'))) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void this.save(event.key === 'Enter' ? 1 : 0);
        return;
      }
      // Enter commits the Frame interval without saving the Screenshot.
      if (event.target === this.intervalInput && event.key === 'Enter' && !hasOtherModifier(event)) {
        this.intervalInput.blur();
        this.stage.focus();
        event.preventDefault();
      }
      return;
    }
    // Let the panel scroll with Page Up/Down and keep its controls out of guide navigation.
    if (this.toolbar.inPanel(event.target as Node) && !isMod(event)) return;
    if (this.guideControls?.handle(event)) return;
    if (isMod(event) && !event.altKey) {
      const tool = this.tools().find(({ code, shift }) => code && code === event.code && Boolean(shift) === event.shiftKey);
      if (tool) this.chooseTool(tool.id);
      else if (event.code === 'KeyI' && event.shiftKey) {
        if (!event.repeat) this.toolbar.toggleInstructions();
      } else if (event.code === selectAllCode && !event.shiftKey) this.selectAll();
      else if (event.code === this.host.preferences.duplicateShortcut && !event.shiftKey) {
        if (!event.repeat) this.duplicateSelected();
      } else if (event.code === undoCode && !event.shiftKey) this.undo();
      else if ((event.code === undoCode && event.shiftKey) || (event.code === redoCode && !event.shiftKey)) this.redo();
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
    const target = event.target as HTMLElement | null;
    if (isMenuKey(event) && this.tool !== 'crop' && this.selection.length && target?.tagName !== 'BUTTON') {
      this.openSelectionMenuAt(this.selection.at(-1)!);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (hasOtherModifier(event)) return;
    if (deleteKeys.includes(event.key) && this.selection.length) this.deleteSelected();
    else if (event.key === 'Enter' && target?.tagName !== 'BUTTON') void this.save();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  // Marking without a pointer, while the image has focus. Returns whether the key was used.
  private onStageKey(event: KeyboardEvent): boolean {
    const { ctrlKey, metaKey, altKey, shiftKey } = event;
    if (ctrlKey || metaKey) return false;
    if (this.tool === 'extract') {
      if (altKey || shiftKey || event.key !== ' ') return false;
      if (!event.repeat) {
        void this.toolbar.extraction.select(this.view());
        this.render();
      }
      return true;
    }
    if (event.key === 'F2' && !altKey && !shiftKey) {
      const mark = this.single;
      if (mark?.type === 'label') this.openLabel({ previous: mark });
      else if (mark?.type === 'step' && this.host.caption) this.describeStep(mark);
      else if (mark?.type === 'magnifier') this.openMagnifier(mark);
      else if (mark?.type === 'spotlight') this.dimming.focus();
      else return false;
      return true;
    }
    if (event.key === 'Tab' && !altKey && this.tool !== 'crop') return this.selectNext(shiftKey ? -1 : 1);
    const step = arrowSteps[event.key];
    if (step && this.selection.length) {
      this.nudge(step[0], step[1], altKey, shiftKey);
      return true;
    }
    if (event.key === ' ' && !altKey && shiftKey && this.tool === 'select') {
      this.selectNext(1, true);
      return true;
    }
    if (event.key === ' ' && !altKey && !shiftKey) return this.place();
    return false;
  }

  // Tab and Shift+Tab walk through the visible marks in drawing order, then the Text areas; past the last
  // one, focus leaves the image.
  private selectNext(direction: 1 | -1, extend = false): boolean {
    const crop = cropOf(this.state!, this.image);
    const marks: Item[] = [...this.state!.marks, ...this.textAreas()].filter((mark) => markVisible(mark, crop, this.state!.margins));
    const last = this.selection.at(-1);
    const current = last ? marks.indexOf(last) : -1;
    const next = current === -1 ? (direction === 1 ? 0 : marks.length - 1) : current + direction;
    const mark = extend ? [...marks.slice(next), ...marks.slice(0, next)].find((item) => !this.selection.includes(item)) : marks[next];
    this.settle();
    // Keep the selection when Tab leaves the Canvas so its toolbar actions remain available.
    if (!mark) return false;
    this.selection = extend ? [...this.selection, mark] : [mark];
    this.render();
    if (this.single?.type === 'magnifier') this.showHint();
    else if (this.single) this.status.setText(this.t.markSelected(this.markLabel(mark), marks.indexOf(mark) + 1, marks.length));
    else this.showHint();
    return true;
  }

  // Pixel edits and recognition areas belong to the captured image. Only visual marks extend into margins.
  private selectionView(): Rect {
    return this.selection.every((item) => item.type === 'step' || item.type === 'label' || item.type === 'magnifier' || isLineTool(item.type))
      ? this.view() : cropOf(this.state!, this.image);
  }

  private position(items: readonly Item[]): void {
    if (!this.state?.margins) return;
    const crop = cropOf(this.state, this.image);
    for (const item of items) placeInMargin(item, crop);
  }

  private moveSelected(dx: number, dy: number): Point {
    const constrain = !!this.state?.margins || this.single?.type === 'magnifier';
    const delta = moveSelection(this.selection, this.selectionView(), dx, dy, this.unit(), constrain);
    if (delta.x || delta.y) this.position(this.selection);
    return delta;
  }

  private nudge(dx: number, dy: number, resize: boolean, far: boolean): void {
    const mark = this.single;
    if (resize && (!mark || mark.type === 'step')) return;
    const gesture = this.adjustment ?? this.session!.begin();
    const burned = this.hasBurnedPixelation();
    const distance = Math.round((far ? 10 : 1) * this.unit());
    if (resize && mark) {
      resizeMark(mark, dx * distance, dy * distance, 4 * this.unit());
      roundMark(mark);
      if (mark.type === 'magnifier') Object.assign(mark.source, keepInside(mark.source, cropOf(this.state!, this.image)));
      this.position([mark]);
    } else {
      const delta = this.moveSelected(dx * distance, dy * distance);
      if (!delta.x && !delta.y) return;
    }
    this.adjustment = gesture;
    this.updateControls();
    this.render();
    if (burned) this.status.setText(this.t.burnedAreaStays);
  }

  // Space places a mark of the current tool in the middle of the image and selects it, ready for the arrow keys.
  private place(): boolean {
    if (this.tool === 'select' || this.tool === 'crop' || this.tool === 'extract') return false;
    if (this.tool === 'label') {
      this.openLabel();
      return true;
    }
    if (this.tool === 'magnifier') {
      const crop = cropOf(this.state!, this.image);
      const w = Math.max(1, Math.round(crop.w / 5)), h = Math.max(1, Math.round(crop.h / 8));
      const source = { x: crop.x + Math.round((crop.w - w) / 2), y: crop.y + Math.round((crop.h - h) / 2), w, h };
      this.addMagnifier(newMagnifier(source, crop, this.view(), this.host.lineStyle('highlight').colour));
      return true;
    }
    const lineStyle = isLineTool(this.tool) ? this.host.lineStyle(this.tool) : undefined;
    const mark = placedMark(this.tool, cropOf(this.state!, this.image), this.host.stepStyle(), lineStyle);
    if (this.insertion && mark.type === 'step') {
      this.insertStep(mark);
      return true;
    }
    if (mark.type === 'redact') mark.fill = this.redactionFill;
    if (mark.type === 'spotlight') mark.intensity = this.intensity;
    this.commit(() => this.add(mark));
    this.selection = [mark];
    this.render();
    this.status.setText(this.t.markPlaced(this.markLabel(mark)));
    if (mark.type === 'step') this.toolbar.instructions.focusStep(mark);
    return true;
  }

  private addMagnifier(mark: Magnifier): void {
    this.commit(() => this.add(mark));
    this.selection = [mark];
    this.setTool('select');
  }

  private add(item: Item): void {
    this.position([item]);
    if (item.type === 'text') this.state!.textAreas.push(item);
    else this.state!.marks.push(item);
  }

  private markLabel(mark: Item): string {
    const label = tools.find(({ id }) => id === mark.type)!.label(this.t);
    if (mark.type === 'label') return `${label} · ${mark.text.split('\n')[0]!.slice(0, 60)}`;
    return mark.type === 'step' ? `${label} ${stepNumbers(this.state!.marks, this.firstStep()).get(mark) ?? ''}`.trim() : label;
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.state || this.drag) return;
    this.settle();
    this.stage.focus();
    const point = this.point(event);
    if (this.tool === 'extract') this.toolbar.extraction.reset();
    if (this.tool === 'label') {
      event.preventDefault();
      const hit = this.hit(point);
      if (hit?.type === 'label') this.openLabel({ previous: hit });
      else this.openLabel({ at: point });
      return;
    }
    if (this.insertion) {
      event.preventDefault();
      this.insertStep({ type: 'step', x: Math.round(point.x), y: Math.round(point.y), ...this.host.stepStyle() });
      return;
    }
    if (event.shiftKey && this.tool === 'select') {
      // Test marks before resize handles so Shift-click can also remove a selected rectangle.
      const hit = this.hit(point);
      if (hit) {
        this.selection = this.selection.includes(hit) ? this.selection.filter((mark) => mark !== hit) : [...this.selection, hit];
        this.showHint();
        this.render();
      }
      return;
    }
    const reach = 7 * this.unit();
    // The selected mark's handles work in every tool but Crop, so a mark placed with Space can be resized right away.
    const markHandle = this.tool !== 'crop' && this.single ? handleAt(markHandles(this.single), point, reach) : null;
    const cropHandle = this.tool === 'crop' ? handleAt(rectHandles(cropOf(this.state, this.image)), point, reach) : null;
    if (markHandle && this.single) {
      this.drag = { kind: 'resize', mark: this.single, handle: markHandle, gesture: this.session!.begin(),
        burned: this.hasBurnedPixelation(), moved: false };
    } else if (cropHandle) {
      this.drag = { kind: 'crop', handle: cropHandle, from: cropOf(this.state, this.image) };
    } else if (this.tool === 'select' || this.tool === 'step') {
      const hit = this.hit(point);
      if (hit && (this.tool === 'select' || hit.type === 'step')) {
        if (!this.selection.includes(hit)) this.selection = [hit];
        this.drag = { kind: 'move', mark: hit, last: point, gesture: this.session!.begin(),
          burned: this.hasBurnedPixelation(), moved: false };
      } else if (this.tool === 'select') {
        this.selection = [];
      } else {
        const mark: Mark = { type: 'step', x: Math.round(point.x), y: Math.round(point.y), ...this.host.stepStyle() };
        this.commit(() => this.add(mark));
        this.selection = [mark];
        if (this.toolbar.instructions.focusStep(mark)) event.preventDefault();
      }
      this.showHint();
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
      if (drag.mark.type === 'magnifier' && drag.handle === 'start') {
        Object.assign(drag.mark.source, keepInside(drag.mark.source, cropOf(this.state!, this.image)));
      }
      this.position([drag.mark]);
      drag.moved = true;
    } else if (drag.kind === 'crop') {
      this.cropDraft = clampRect(resizeRect(drag.from, drag.handle, point, 8 * this.unit()), this.image);
    } else if (drag.kind === 'move') {
      const dx = point.x - drag.last.x, dy = point.y - drag.last.y;
      if (Math.round(dx) || Math.round(dy)) drag.moved = true;
      const delta = this.moveSelected(dx, dy);
      drag.last.x += delta.x;
      drag.last.y += delta.y;
    } else {
      const shape = this.shape(drag.start, point);
      if (shape.type === 'crop' || shape.type === 'extract') this.cropDraft = shape;
      else {
        this.position([shape]);
        this.draft = shape;
      }
    }
    this.render();
  };

  private onPointerUp = (event: PointerEvent): void => {
    const { drag } = this;
    if (!drag || !this.state) return;
    this.drag = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (drag.kind === 'move' || drag.kind === 'resize') {
      if (drag.kind === 'resize' && drag.moved) roundMark(drag.mark);
      if (drag.gesture.end()) {
        this.changed();
        if (drag.burned) this.status.setText(this.t.burnedAreaStays);
      } else {
        if (drag.kind === 'move' && !drag.moved && this.selection.length > 1) {
          // A click picks one member. A drag on that same member moves the whole selection.
          this.selection = [drag.mark];
          this.showHint();
        }
        this.render();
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
    const drawn = shape.type === 'magnifier' ? shape.source : shape;
    const big = 'x1' in drawn
      ? Math.hypot(drawn.x2 - drawn.x1, drawn.y2 - drawn.y1) >= minimum * 2
      : 'w' in drawn && drawn.w >= minimum && drawn.h >= minimum;
    if (!big) {
      this.render();
      this.status.setText(shape.type === 'arrow' ? this.t.tooShort : this.t.tooSmall);
      return;
    }
    if (shape.type === 'extract') {
      void this.toolbar.extraction.select(shape);
      this.render();
    } else if (shape.type === 'crop') this.applyCrop(shape);
    else if (shape.type === 'magnifier') this.addMagnifier(shape);
    else this.commit(() => this.add(shape));
  };

  private onPointerCancel = (): void => {
    const drag = this.drag;
    this.drag = null;
    if (drag?.kind === 'move' || drag?.kind === 'resize') {
      drag.gesture.cancel();
      if (drag.moved) this.showFrame(this.current);
    }
    this.draft = null;
    this.cropDraft = null;
    this.selection = [];
    this.showHint();
    this.render();
  };

  // Right-clicking a member keeps the selection intact.
  private onContextMenu = (event: MouseEvent): void => {
    if (!this.state || this.drag || this.tool === 'crop' || this.tool === 'extract') return;
    const hit = this.hit(this.point(event));
    if (!hit) return;
    event.preventDefault();
    this.settle();
    if (!this.selection.includes(hit)) this.selection = [hit];
    this.stage.focus();
    this.showHint();
    this.render();
    this.selectionMenu().showAtMouseEvent(event);
  };

  private openSelectionMenuAt(mark: Item): void {
    const rect = this.canvas.getBoundingClientRect();
    const view = this.view();
    const bounds = markBounds(mark, this.unit());
    const anchor = { x: bounds.x + bounds.w / 2, y: bounds.y + (mark.type === 'highlight' ? 0 : bounds.h / 2) };
    const x = rect.left + (anchor.x - view.x) * (rect.width / view.w);
    const y = rect.top + (anchor.y - view.y) * (rect.height / view.h);
    this.selectionMenu().showAtPosition({ x, y }, this.canvas.ownerDocument);
  }

  private selectionMenu(): Menu {
    const { t } = this;
    const menu = new Menu();
    const selected = this.single;
    if (selected?.type === 'spotlight') {
      menu.addItem((item) => item.setTitle(t.spotlightDimming).setIcon('sun').onClick(() => this.dimming.focus()));
      menu.addSeparator();
    }
    if (selected?.type === 'magnifier') {
      menu.addItem((item) => item.setTitle(t.editMagnifier).setIcon('zoom-in').onClick(() => this.openMagnifier(selected)));
      menu.addSeparator();
    }
    if (selected?.type === 'label') {
      menu.addItem((item) => item.setTitle(t.editLabel).setIcon('pencil').onClick(() => this.openLabel({ previous: selected })));
      menu.addSeparator();
    }
    if (selected?.type === 'step') {
      if (this.host.caption) menu.addItem((item) => item.setTitle(t.describeStep).setIcon('file-text').onClick(() => this.describeStep(selected)));
      menu.addItem((item) => item.setTitle(t.insertStepBefore).setIcon('arrow-up-from-line')
        .onClick(() => this.startInsertion({ anchor: selected, side: 'before' })));
      menu.addItem((item) => item.setTitle(t.insertStepAfter).setIcon('arrow-down-from-line')
        .onClick(() => this.startInsertion({ anchor: selected, side: 'after' })));
      menu.addItem((item) => item.setTitle(t.changeStepNumber).setIcon('list-ordered').onClick(() => this.openSteps(true)));
      menu.addSeparator();
    }
    if (isStyledMark(selected)) {
      this.addMarkStyle(menu, selected);
      menu.addSeparator();
    }
    menu.addItem((item) => item.setTitle(t.copyMarks).setIcon('copy').onClick(() => void this.copyFromMenu()));
    menu.addItem((item) => item.setTitle(t.duplicateMarks).setIcon('copy-plus').onClick(() => this.duplicateSelected()));
    menu.addItem((item) => item.setTitle(t.deleteMark).setIcon('trash-2').setWarning(true).onClick(() => this.deleteSelected()));
    return menu;
  }

  private addMarkStyle(menu: Menu, mark: StyledMark): void {
    if (mark.type === 'redact') {
      this.addRedactionColours(menu, mark.fill, (fill) => this.restyle([mark], { fill }, (a, b) => a.fill === b.fill));
    } else if (mark.type === 'step') {
      const label = String(stepNumbers(this.state!.marks, this.firstStep()).get(mark) ?? '');
      this.addStepStyleItems(menu, mark, label, (change) => this.restyle([mark], change, sameStepStyle));
      const steps = this.state!.marks.filter((other): other is StepMark => other.type === 'step');
      this.addStyleActions(menu, mark.type, steps.every((other) => sameStepStyle(other, mark)),
        sameStepStyle(mark, this.host.stepStyle()),
        () => this.restyle(steps, stepStyleOf(mark), sameStepStyle),
        () => this.setDefaultStepStyle(stepStyleOf(mark)));
    } else {
      this.addLineStyleItems(menu, mark.type, mark, (change) => this.restyle([mark], change, sameLineStyle));
      const lines = this.state!.marks.filter((other): other is LineMark => other.type === mark.type);
      this.addStyleActions(menu, mark.type, lines.every((other) => sameLineStyle(other, mark)),
        sameLineStyle(mark, this.host.lineStyle(mark.type)),
        () => this.restyle(lines, lineStyleOf(mark), sameLineStyle),
        () => this.setDefaultLineStyle(mark.type, lineStyleOf(mark)));
    }
  }

  private addStyleActions(menu: Menu, tool: Exclude<StyleTool, 'redact'>, allMatch: boolean, defaultMatches: boolean,
    applyToAll: () => void, useForNew: () => Promise<void>): void {
    menu.addSeparator();
    menu.addItem((item) => item.setTitle(this.t.applyToAll[tool]).setIcon('copy-check')
      .setDisabled(allMatch).onClick(applyToAll));
    menu.addItem((item) => item.setTitle(this.t.useAsDefault[tool]).setIcon('pin')
      .setDisabled(defaultMatches).onClick(() => void useForNew()));
  }

  private addSizeItems(menu: Menu, current: StepSize, apply: (size: StepSize) => void): void {
    const { t } = this;
    menu.addItem((item) => item.setTitle(t.menuSize).setIsLabel(true));
    for (const size of stepSizes) {
      menu.addItem((item) => item.setTitle(t.stepSizeName[size]).setChecked(current === size).onClick(() => apply(size)));
    }
  }

  private addRedactionColours(menu: Menu, current: string, apply: (fill: string) => void): void {
    const { t } = this;
    const choices = [['#000000', t.paletteName.black], ['#ffffff', t.colourWhite]] as const;
    for (const [fill, name] of choices) {
      menu.addItem((item) => item.setTitle(swatchTitle(name, { fill })).setChecked(fill === current.toLowerCase())
        .onClick(() => apply(fill)));
    }
    const custom = !choices.some(([fill]) => fill === current.toLowerCase());
    menu.addItem((item) => item.setTitle(swatchTitle(t.colourCustom, custom ? { fill: current } : null))
      .setChecked(custom).onClick(() => {
        let fill = current;
        new MarkColoursModal(this.app, t, t.redactionColour, [
          { label: t.menuColour, value: current, change: (colour) => { fill = colour; } },
        ], (ctx) => {
          ctx.fillStyle = fill;
          ctx.fillRect(22, 52, 132, 72);
        }, () => apply(fill)).open();
      }));
  }

  private addColourItems(menu: Menu, current: { fill: string; ink?: string }, chosen: PaletteId | null,
    apply: (colours: StepColours) => void, custom: () => void): void {
    const { t } = this;
    menu.addSeparator();
    menu.addItem((item) => item.setTitle(t.menuColour).setIsLabel(true));
    for (const { id, colours } of stepPalette) {
      const swatch = current.ink ? colours : { fill: colours.fill };
      menu.addItem((item) => item.setTitle(swatchTitle(t.paletteName[id], swatch)).setChecked(chosen === id)
        .onClick(() => apply(colours)));
    }
    menu.addItem((item) => item.setTitle(swatchTitle(t.colourCustom, chosen ? null : current)).setChecked(!chosen)
      .onClick(custom));
  }

  private addStepStyleItems(menu: Menu, current: StepStyle, label: string, apply: (change: Partial<StepStyle>) => void): void {
    menu.addItem((item) => item.setTitle(this.t.stepNumbering).setIcon('list-ordered').onClick(() => this.openStepNumbering()));
    menu.addSeparator();
    this.addSizeItems(menu, current.size, (size) => apply({ size }));
    this.addColourItems(menu, current, paletteEntry(current), apply, () => {
      const { t } = this;
      const colours = { fill: current.fill, ink: current.ink };
      const unit = 4;
      const radius = stepRadii[current.size] * unit;
      const font = this.host.style().font;
      new MarkColoursModal(this.app, t, t.customTitle.step, [
        { label: t.customFill, value: colours.fill, change: (fill) => { colours.fill = fill; } },
        { label: t.customInk, value: colours.ink, change: (ink) => { colours.ink = ink; } },
      ], (ctx) => drawStep(ctx, 88, 88, radius, unit, label, colours, font), () => apply(colours)).open();
    });
  }

  private addLineStyleItems(menu: Menu, tool: LineTool, current: LineStyle, apply: (change: Partial<LineStyle>) => void): void {
    this.addSizeItems(menu, current.size, (size) => apply({ size }));
    const chosen = stepPalette.find(({ colours }) => colours.fill === current.colour.toLowerCase())?.id ?? null;
    this.addColourItems(menu, { fill: current.colour }, chosen, ({ fill }) => apply({ colour: fill }), () => {
      const { t } = this;
      const preview: LineMark = tool === 'highlight'
        ? { type: 'highlight', x: 30, y: 46, w: 116, h: 84, ...current }
        : { type: 'arrow', x1: 30, y1: 126, x2: 146, y2: 50, ...current };
      new MarkColoursModal(this.app, t, t.customTitle[tool], [
        { label: t.menuColour, value: preview.colour, change: (colour) => { preview.colour = colour; } },
      ], (ctx) => drawLineMark(ctx, preview, 4), () => apply({ colour: preview.colour })).open();
    });
  }

  private restyle<M extends StyledMark>(marks: M[], change: Partial<StepStyle & LineStyle>,
    same: (a: M, b: M) => boolean): void {
    if (!this.state) return;
    const targets = marks.filter((mark) => this.state!.marks.includes(mark) && !same(mark, { ...mark, ...change }));
    if (!targets.length) return;
    this.commit(() => { for (const mark of targets) Object.assign(mark, change); });
  }

  private setUpStyleButton(tool: StyleTool, element: HTMLButtonElement): void {
    this.styleDots.set(tool, element.createSpan({ cls: 'editable-screenshots-style-dot', attr: { 'aria-hidden': 'true' } }));
    this.updateStyleDot(tool);
    element.setAttribute('aria-description', this.t.styleButtonTip[tool]);
    element.addEventListener('contextmenu', (event) => {
      if (!this.state) return;
      event.preventDefault();
      this.defaultStyleMenu(tool).showAtMouseEvent(event);
    });
    element.addEventListener('keydown', (event) => {
      if (!this.state || !isMenuKey(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = element.getBoundingClientRect();
      this.defaultStyleMenu(tool).showAtPosition({ x: bounds.left, y: bounds.bottom }, element.ownerDocument);
    });
  }

  private defaultStyleMenu(tool: StyleTool): Menu {
    this.setTool(tool, true);
    const menu = new Menu();
    if (tool === 'redact') {
      this.addRedactionColours(menu, this.redactionFill, (fill) => {
        this.redactionFill = fill;
        this.updateStyleDot(tool);
      });
    } else if (tool === 'step') {
      const next = String(this.firstStep() + stepNumbers(this.state!.marks).size);
      this.addStepStyleItems(menu, this.host.stepStyle(), next,
        (change) => void this.setDefaultStepStyle({ ...this.host.stepStyle(), ...change }));
    } else {
      this.addLineStyleItems(menu, tool, this.host.lineStyle(tool),
        (change) => void this.setDefaultLineStyle(tool, { ...this.host.lineStyle(tool), ...change }));
    }
    return menu;
  }

  private async setDefaultStepStyle(style: StepStyle): Promise<void> {
    await this.host.setStepStyle(style);
    this.updateStyleDot('step');
  }

  private async setDefaultLineStyle(tool: LineTool, style: LineStyle): Promise<void> {
    await this.host.setLineStyle(tool, style);
    this.updateStyleDot(tool);
  }

  private updateStyleDot(tool: StyleTool): void {
    const colours = tool === 'step' ? this.host.stepStyle()
      : { fill: tool === 'redact' ? this.redactionFill : this.host.lineStyle(tool).colour };
    const dot = this.styleDots.get(tool);
    if (dot) setSwatchColours(dot, colours);
  }

  // Shows what a press would grab: a handle to resize, a mark to move, or nothing beyond the tool's own pointer.
  private updateHover(point: Point): void {
    if (!this.state) return;
    const reach = 7 * this.unit();
    let hover: string | null = null;
    if (this.tool === 'crop') {
      const handle = handleAt(rectHandles(cropOf(this.state, this.image)), point, reach);
      hover = handle ? handleCursors[handle] : null;
    } else {
      const handle = this.single ? handleAt(markHandles(this.single), point, reach) : null;
      const grabs = this.tool === 'select' || (this.tool === 'step' && !this.insertion);
      const hit = handle || !grabs ? null : this.hit(point);
      if (handle) hover = handleCursors[handle];
      else if (hit && (this.tool === 'select' || hit.type === 'step')) hover = 'move';
    }
    if (hover) this.stage.dataset.hover = hover;
    else delete this.stage.dataset.hover;
  }

  private shape(start: Point, end: Point): Shape {
    if (this.tool === 'arrow') {
      return { type: 'arrow', x1: Math.round(start.x), y1: Math.round(start.y), x2: Math.round(end.x), y2: Math.round(end.y), ...this.host.lineStyle('arrow') };
    }
    const bounds = rectBetween(start, end);
    if (this.tool === 'extract') return { type: 'extract', ...bounds };
    if (this.tool === 'highlight') return { type: 'highlight', ...bounds, ...this.host.lineStyle('highlight') };
    if (this.tool === 'crop') return { type: 'crop', ...clampRect(bounds, this.image) };
    const crop = cropOf(this.state!, this.image);
    const rect = clampRect({ ...bounds, x: bounds.x - crop.x, y: bounds.y - crop.y }, { width: crop.w, height: crop.h });
    rect.x += crop.x;
    rect.y += crop.y;
    if (this.tool === 'magnifier') return newMagnifier(rect, crop, this.view(), this.host.lineStyle('highlight').colour);
    if (this.tool === 'text') return { type: 'text', ...rect };
    if (this.tool === 'pixelate') return { type: 'pixelate', ...rect };
    if (this.tool === 'spotlight') return { type: 'spotlight', ...rect, intensity: this.intensity };
    return { type: 'redact', ...rect, fill: this.redactionFill };
  }

  // A drawn crop ends the Crop tool; adjusting one by its handles keeps it, so the next edge can follow.
  private applyCrop({ x, y, w, h }: Rect, keepTool = false): void {
    const whole = x === 0 && y === 0 && w === this.image.width && h === this.image.height;
    this.commit(() => { this.state!.crop = whole ? null : { x, y, w, h }; });
    if (!keepTool) this.setTool('select');
    this.warnHiddenMarks();
  }

  private warnHiddenMarks(): void {
    const crop = cropOf(this.state!, this.image);
    const hidden = this.state!.marks.filter((mark) => !markVisible(mark, crop, this.state!.margins)).length;
    if (hidden) new Notice(this.t.hiddenMarks(hidden));
  }

  private createReview(parent: HTMLElement): void {
    this.preview = parent.createDiv({ cls: 'editable-screenshots-replacement' });
    this.previewText = this.preview.createSpan({ text: this.t.replacementPreview, attr: { role: 'status' } });
    this.review = this.preview.createEl('label');
    this.reviewed = this.review.createEl('input', { attr: { type: 'checkbox' } });
    this.reviewLabel = this.review.createSpan();
    this.reviewed.addEventListener('change', () => {
      this.session?.preview?.confirm(this.session.frame.state, this.reviewed.checked);
      this.showHint();
    });
  }

  // Beneath the image: a thumbnail per Frame, the button that adds one, and how long each Frame shows.
  private createFilmstrip(parent: HTMLElement): void {
    const { t } = this;
    const row = parent.createDiv({ cls: 'editable-screenshots-frames' });
    this.filmstrip = row.createDiv({ cls: 'editable-screenshots-filmstrip', attr: { role: 'toolbar', 'aria-label': t.frames } });
    const add = row.createEl('button', { cls: 'editable-screenshots-button editable-screenshots-add-frame', attr: { type: 'button' } });
    setIcon(add.createSpan({ cls: 'editable-screenshots-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    add.createSpan({ text: t.addFrame });
    setTooltip(add, t.addFrameTip, { placement: 'top' });
    add.addEventListener('click', () => this.chooseFrameSource());
    this.replaceButton = row.createEl('button', { cls: 'editable-screenshots-button', attr: { type: 'button', 'aria-haspopup': 'menu' } });
    this.replaceButton.createSpan({ text: t.replaceScreenshot });
    setIcon(this.replaceButton.createSpan({ cls: 'editable-screenshots-icon', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
    this.replaceButton.addEventListener('click', () => {
      if (!this.session?.canReplace || !this.host.replacementImages) return;
      this.replacementPicker = new ReplacementPicker(this.app, t, this.host.replacementImages,
        (source) => void this.readImage('replace', source));
      this.replacementPicker.show(this.replaceButton);
    });
    this.intervalSetting = row.createEl('label', { cls: 'editable-screenshots-interval' });
    this.intervalSetting.createSpan({ text: t.intervalLabel });
    this.intervalInput = this.intervalSetting.createEl('input', {
      attr: { type: 'number', min: String(minInterval / 1000), max: String(maxInterval / 1000), step: '0.5' },
    });
    this.intervalSetting.createSpan({ text: t.seconds });
    this.intervalInput.addEventListener('change', () => {
      const interval = clampInterval(Number(this.intervalInput.value) * 1000);
      if (interval === this.interval) {
        this.intervalInput.value = String(interval / 1000);
        return;
      }
      this.settle();
      this.session!.setInterval(interval);
      this.changed();
    });
  }

  private viewLabel(index: number): string {
    return this.session?.comparison ? this.t.comparisonSide(index + 1) : this.t.frameLabel(index + 1, this.frames.length);
  }

  // Drawn again after every change, so each thumbnail shows its Frame's marks and the numbers that continue across them.
  private updateFilmstrip(): void {
    if (!this.filmstrip) return;
    const focused = this.filmstrip.contains(this.filmstrip.ownerDocument.activeElement);
    this.filmstrip.empty();
    const style = this.host.style();
    for (const [index, frame] of this.frames.entries()) {
      const label = this.viewLabel(index);
      const thumb = this.filmstrip.createEl('button', {
        cls: 'editable-screenshots-thumb', attr: { type: 'button', 'aria-label': label, draggable: String(!this.comparisonControls) },
      });
      thumb.toggleClass('is-current', index === this.current);
      thumb.setAttribute('aria-pressed', String(index === this.current));
      const source = this.host.comparisonSources?.[index];
      setTooltip(thumb, source ? `${label} · ${source}` : label, { placement: 'top' });
      const crop = canvasOf(frame.state, frame.shot.image);
      const scale = Math.min(thumbnailSize / crop.w, thumbnailSize / crop.h, 1);
      const canvas = thumb.createEl('canvas', { attr: { 'aria-hidden': 'true' } });
      const ratio = thumb.ownerDocument.defaultView?.devicePixelRatio ?? 1;
      canvas.width = Math.max(1, Math.round(crop.w * scale * ratio));
      canvas.height = Math.max(1, Math.round(crop.h * scale * ratio));
      canvas.setCssStyles({ width: `${Math.round(crop.w * scale)}px`, height: `${Math.round(crop.h * scale)}px` });
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale * ratio, scale * ratio);
        drawShot(ctx, frame.shot.image, frame.state, style, { view: crop, firstStep: this.session!.firstStep(index) });
      }
      thumb.addEventListener('click', () => {
        if (index !== this.current) this.showFrame(index);
        thumb.focus();
      });
      if (this.comparisonControls) continue;
      thumb.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.frameMenu(index).showAtMouseEvent(event);
      });
      thumb.addEventListener('keydown', (event) => this.onThumbKey(event, index));
      thumb.addEventListener('dragstart', (event) => {
        this.dragged = index;
        event.dataTransfer?.setData('text/plain', String(index));
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      thumb.addEventListener('dragover', (event) => {
        if (this.dragged === null) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      });
      thumb.addEventListener('drop', (event) => {
        event.preventDefault();
        if (this.dragged !== null) this.moveFrame(this.dragged, index);
        this.dragged = null;
      });
      thumb.addEventListener('dragend', () => { this.dragged = null; });
    }
    if (focused) (this.filmstrip.children[this.current] as HTMLElement | undefined)?.focus();
    this.comparisonControls?.update();
    this.intervalSetting.toggle(this.frames.length > 1 && !this.comparisonControls);
    if (this.intervalInput.ownerDocument.activeElement !== this.intervalInput) this.intervalInput.value = String(this.interval / 1000);
  }

  // Delete removes the Frame, Alt+Left and Alt+Right move it, Shift+F10 or the Menu key opens its menu.
  private onThumbKey(event: KeyboardEvent, index: number): void {
    const { altKey, ctrlKey, metaKey, shiftKey } = event;
    let used = true;
    if (deleteKeys.includes(event.key) && !altKey && !ctrlKey && !metaKey && !shiftKey) this.deleteFrame(index);
    else if (altKey && !ctrlKey && !metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      this.moveFrame(index, index + (event.key === 'ArrowLeft' ? -1 : 1));
    } else if (isMenuKey(event)) {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      this.frameMenu(index).showAtPosition({ x: rect.left, y: rect.bottom }, this.filmstrip.ownerDocument);
    } else {
      used = false;
    }
    if (used) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  private frameMenu(index: number): Menu {
    const { t } = this;
    const menu = new Menu();
    menu.addItem((item) => item.setTitle(t.moveFrameLeft).setIcon('arrow-left').setDisabled(index === 0)
      .onClick(() => this.moveFrame(index, index - 1)));
    menu.addItem((item) => item.setTitle(t.moveFrameRight).setIcon('arrow-right').setDisabled(index === this.frames.length - 1)
      .onClick(() => this.moveFrame(index, index + 1)));
    menu.addItem((item) => item.setTitle(t.duplicateFrame).setIcon('copy').onClick(() => this.duplicateFrame(index)));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle(t.deleteFrame).setIcon('trash-2').setWarning(true).setDisabled(this.frames.length < 2)
      .onClick(() => this.deleteFrame(index)));
    return menu;
  }

  private moveFrame(from: number, to: number): void {
    if (!this.session) return;
    this.settle();
    if (this.session.moveFrame(from, to)) this.showFrame(this.session.current);
  }

  // The copy gets the same Original and marks; saving gives it an Original of its own.
  private duplicateFrame(index: number): void {
    if (!this.session) return;
    this.settle();
    this.session.duplicateFrame(index);
    this.showFrame(this.session.current);
  }

  private deleteFrame(index: number): void {
    if (!this.session) return;
    this.settle();
    if (this.session.deleteFrame(index)) this.showFrame(this.session.current);
  }

  private async copyFromMenu(): Promise<void> {
    if (!this.state || !this.selection.length || this.drag || this.saving) return;
    this.stage.focus();
    const count = this.selection.length;
    try {
      await this.host.markClipboard.copyFromMenu(this.state, this.selection, navigator.clipboard);
      if (this.opened) this.status.setText(this.t.copiedMarks(count, shortcutLabel(this.t, 'KeyV')));
    } catch {
      if (this.opened) this.status.setText(this.t.copyWithKeys(shortcutLabel(this.t, 'KeyC')));
    }
  }

  private onCopy = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || this.labelModal || isInputTarget(event.target) || !event.clipboardData || !this.state ||
        !this.selection.length || this.drag || this.saving) return;
    this.host.markClipboard.copy(this.state, this.selection, event.clipboardData);
    event.preventDefault();
    event.stopPropagation();
    this.status.setText(this.t.copiedMarks(this.selection.length, shortcutLabel(this.t, 'KeyV')));
  };

  // An image always adds a Frame, even if marks were copied earlier in this editor.
  private onPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || this.labelModal || !this.state || this.drag || this.saving || this.readingImage ||
        this.addingNoteFrames || isInputTarget(event.target)) return;
    const image = takePastedImage(event, 'frame');
    if (image && this.comparisonControls) new Notice(this.t.comparisonStill);
    else if (image) void this.addFrame(image.blob);
    else if (this.host.markClipboard.matches(event.clipboardData)) {
      event.preventDefault();
      event.stopPropagation();
      this.pasteMarks();
    }
  };

  private pasteMarks(): void {
    if (!this.session || this.drag || this.saving || this.readingImage || this.addingNoteFrames) return;
    const items = this.host.markClipboard.read(this.session.frame.state.crop);
    if (!items.length) return;
    if (!this.host.textAreas() && items.some((item) => item.type === 'text')) {
      this.status.setText(this.t.enableTextForPaste);
      return;
    }
    this.settle();
    this.session.paste(items);
    this.selectReused(items);
  }

  private openPresets(mode: 'save' | 'apply'): void {
    if (!this.state || this.drag || this.saving || this.readingImage || this.addingNoteFrames || this.presetModal) return;
    this.settle();
    const { width, height } = this.image;
    this.presetModal = new PresetModal(this.app, this.t, this.host.presets, this.host.textAreas(),
      mode === 'save' ? { width, height, state: this.state } : null, (layout) => {
        this.presetModal = undefined;
        if (!this.opened) return;
        this.stage.focus();
        if (layout) this.reuse(layout);
      });
    this.presetModal.open();
  }

  private reuse(layout: AnnotationLayout): void {
    if (!this.session || this.drag || this.saving || this.readingImage || this.addingNoteFrames) return;
    this.settle();
    const items = this.session.applyLayout(layout);
    if (!items) {
      new Notice(this.t.presetOutside);
      return;
    }
    this.selectReused(items);
    if (layout.state.crop || layout.state.margins) this.warnHiddenMarks();
  }

  private selectReused(items: Item[]): void {
    this.selection = items;
    this.setTool('select');
    this.changed();
    this.stage.focus();
  }

  private chooseFrameSource(): void {
    if (this.comparisonControls) {
      new Notice(this.t.comparisonStill);
      return;
    }
    if (!this.state || this.saving || this.addingNoteFrames || this.framePicker) return;
    const taken = this.session!.takenFingerprints();
    this.framePicker = new FramePicker(this.app, this.t, () => this.host.noteImages(), taken, (choice) => {
      this.framePicker = null;
      if (choice === 'clipboard') void this.readImage('frame', 'clipboard');
      else if (choice?.length) void this.addNoteFrames(choice);
    });
    this.framePicker.open();
  }

  private async addNoteFrames(images: NoteImage[]): Promise<void> {
    this.addingNoteFrames = true;
    this.updateControls();
    const shots: Shot[] = [];
    let inserted = false;
    try {
      // Identical images picked together make one Frame, as an image already in the sequence makes none.
      for (const image of this.session!.newImages(images)) {
        if (!this.opened) return;
        shots.push(await this.host.noteFrame(image));
      }
      inserted = this.insertFrames(shots);
    } catch (error) {
      console.error('Editable Screenshots: a note image could not be read', error);
      new Notice(this.t.openFailed);
    } finally {
      if (!inserted) for (const shot of shots) shot.image.close();
      this.addingNoteFrames = false;
      if (this.opened) this.updateControls();
    }
  }

  private async readImage(action: 'frame' | 'replace', source: 'clipboard' | ReplacementFile): Promise<void> {
    const session = this.session;
    if (!this.opened || !session || this.saving || this.readingImage || this.drag || this.addingNoteFrames) return;
    if (action === 'replace' && !session.canReplace) return;
    this.settle();
    this.readingImage = true;
    this.surface.contentEl.inert = true;
    this.updateControls();
    try {
      let capture;
      if (source === 'clipboard') {
        const blob = await clipboardImage(navigator.clipboard);
        if (!this.opened) return;
        if (!blob) {
          new Notice(this.t.noClipboardImage);
          return;
        }
        if (action === 'frame') return await this.addFrame(blob);
        capture = { bytes: await blob.arrayBuffer(), type: blob.type };
      } else {
        capture = await readReplacementFile(source, session.still!);
      }
      if (!this.opened) return;
      const shot = await this.decodeFrame(capture.bytes, capture.type);
      if (!shot) return;
      if (await this.placeReplacement(session, shot)) this.showForReview(0);
    } catch (error) {
      if (!this.opened) return;
      if (error instanceof CurrentScreenshot) new Notice(this.t.currentScreenshot);
      else {
        console.warn('Editable Screenshots: the image could not be read', error);
        new Notice(source === 'clipboard' ? this.t.noClipboardImage : this.t.replacementFailed);
      }
    } finally {
      this.readingImage = false;
      if (this.opened) {
        this.surface.contentEl.inert = false;
        this.updateControls();
        this.stage.focus();
      }
    }
  }

  private showForReview(index: number): void {
    this.showFrame(index);
    this.setTool(redactionOutsideCrop(this.state!) ? 'crop' : 'select');
  }

  private async placeReplacement(session: EditSession, shot: Shot): Promise<boolean> {
    let replaced = false;
    try {
      if (!this.opened) return false;
      const { state } = session.frame;
      let bounds: Rect | null = fullCrop(shot.image);
      if (state.crop || state.marks.length || state.textAreas.length) {
        bounds = await new Promise<Rect | null>((resolve) => {
          this.alignment = new AlignmentModal(this.app, this.t, session.frame, shot.image, this.host.style(), resolve, session.startingNumber);
          this.alignment.open();
        });
      }
      replaced = this.opened && bounds !== null && session.replace(shot, bounds);
      return replaced;
    } finally {
      this.alignment = undefined;
      if (!replaced) shot.image.close();
    }
  }

  private async addFrame(blob: Blob): Promise<void> {
    const shot = await this.decodeFrame(await blob.arrayBuffer(), blob.type);
    if (shot && !this.insertFrames([shot])) shot.image.close();
  }

  private async decodeFrame(bytes: ArrayBuffer, type: string): Promise<Shot | null> {
    try {
      return await this.host.frameFromBytes(bytes, type);
    } catch (error) {
      if (error instanceof StoreError && error.kind === 'animated') {
        new Notice(this.t.animatedRefused);
      } else {
        console.error('Editable Screenshots: the Frame image could not be read', error);
        new Notice(this.t.openFailed);
      }
      return null;
    }
  }

  private insertFrames(shots: Shot[]): boolean {
    if (!this.opened || !this.session || this.saving) return false;
    this.settle();
    this.session.insertFrames(shots);
    this.showFrame(this.session.current);
    this.setTool(this.host.preferences.drawingTool(this.host.textAreas()));
    this.stage.focus();
    return true;
  }

  private showClipping(): void {
    // A wholly hidden paste must remain reachable after deselection, Undo or a change of Frame.
    const crop = cropOf(this.state!, this.image);
    let clipped = clippedItems(this.selection, crop, this.state!.margins);
    const selected = clipped.size > 0;
    if (!selected) clipped = clippedItems(this.session!.pastedItems, crop, this.state!.margins);
    this.clipping.toggle(clipped.size > 0);
    if (clipped.size) {
      const items = [...clipped].map(([kind, count]) => `${this.t.outsideKinds[kind]} × ${count}`);
      const message = this.t.clippedSelection(items.join(', '));
      if (this.clippedText.textContent !== message) this.clippedText.setText(message);
      this.fitButton.toggle(selected);
      this.selectPasted.toggle(!selected);
    }
  }

  private render(): void {
    if (!this.state) return;
    // Keep the canvas still while a pointer gesture is in progress.
    if (!this.drag) {
      this.showClipping();
      const showDimming = this.tool === 'spotlight' || this.selection.some((item) => item.type === 'spotlight');
      this.spotlightBar.toggle(showDimming);
      if (showDimming) {
        const intensity = this.intensity;
        this.dimming.value = String(intensity);
        this.dimming.setAttribute('aria-valuetext', intensity + '%');
        this.dimmingValue.setText(intensity + '%');
      }
      if (this.toolbar.steps.open) this.toolbar.steps.update(this.state, cropOf(this.state, this.image), this.firstStep(), this.single);
      this.toolbar.instructions.refresh();
    }
    const style = hasStyleOptions(this.single) ? 'selection'
      : !this.selection.length && isStyleTool(this.tool) ? 'default' : null;
    this.toolbar.context(style, this.selection.length > 0, this.tool === 'crop', !!this.state.crop);
    if (this.frame) return;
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
    this.canvas.toggleClass('has-transparent-margins', !cropping && this.state.margins?.fill === null);
    drawShot(this.ctx, this.image, this.state, this.host.style(), {
      view, showHidden: cropping, draft: cropping ? null : this.draft, selected: this.selection, firstStep: this.firstStep(),
      spotlightGuides: this.tool === 'spotlight',
      textAreas: this.tool !== 'extract' && this.host.textAreas(),
    });
    if (cropping) drawCropFrame(this.ctx, view, this.cropDraft ?? cropOf(this.state, this.image), this.unit());
    const area = this.cropDraft ?? this.toolbar.extraction.area;
    if (this.tool === 'extract' && area) drawCropFrame(this.ctx, view, area, this.unit(), false);
  }

  private previewGuide(prefix: string, instructions: string): void {
    const { caption, name, templates } = this.host;
    if (!caption || this.documentation || !this.readyToSave()) return;
    this.documentation = new DocumentationModal(this.app, this.t, templates ?? [], {
      note: caption.note, prefix, instructions, editing: true,
      title: name.replace(/\.[^.]+$/, ''),
      screenshot: caption.screenshot ?? `![[${name}]]`,
      recognizedText: this.imageChanged() ? undefined : caption.recognizedText,
      insert: async (guide, includedInstructions) => {
        await this.save(0, guide, includedInstructions);
        return !this.opened;
      },
    }, () => { this.documentation = undefined; });
    this.documentation.open();
  }

  // Resolve outstanding image reviews before the author starts filling out a guide.
  private readyToSave(): boolean {
    // A drag is only a preview. Saving during it could omit the Redaction the author is looking at.
    if (!this.session || this.drag || this.saving || this.unsavedPrompt || this.addingNoteFrames || this.readingImage) return false;
    this.settle();
    const invalid = this.frames.findIndex(({ state, shot }) => marginProblem(state.margins, canvasOf(state, shot.image), this.outputType));
    if (invalid !== -1) {
      this.showFrame(invalid);
      this.openMargins();
      return false;
    }
    const unchecked = this.session.uncheckedFrame;
    if (unchecked !== -1) {
      this.showForReview(unchecked);
      this.status.setText(this.t.reviewRequired);
      this.reviewed.focus();
      return false;
    }
    return true;
  }

  private async confirmDraft(options: UnsavedOptions): Promise<UnsavedChoice | null> {
    const choice = await new Promise<UnsavedChoice | null>((resolve) => {
      this.unsavedPrompt = new UnsavedModal(this.app, this.t, options, resolve);
      this.unsavedPrompt.open();
    });
    this.unsavedPrompt = null;
    return this.opened ? choice : null;
  }

  private async save(move: GuideMove = 0, caption?: Caption, instructions = caption?.text): Promise<void> {
    if (!this.session || !this.readyToSave()) return;
    const focused = this.surface.contentEl.ownerDocument.activeElement as HTMLElement | null;
    this.saving = true;
    this.surface.contentEl.inert = true;
    this.updateControls();
    try {
      // A regular save must neither edit a note implicitly nor silently lose text. An explicit
      // insertion (including a template) also needs confirmation if it omits part of the draft.
      const unchanged = !this.imageChanged();
      const draft = this.toolbar.instructions.draft();
      const t = this.t;
      if (draft && !caption) {
        const choice = await this.confirmDraft({
          title: t.draftTitle,
          body: t.draftSave(draft.note, unchanged),
          warning: draft.omitted ? t.draftOmitted : !draft.caption ? t.draftUnavailable : undefined,
          discard: unchanged ? t.discardDraft : t.saveImageOnly,
          save: draft.caption && !draft.omitted ? draft.label : undefined,
        });
        if (!choice) return;
        if (choice === 'save') caption = draft.caption;
        else if (unchanged) return this.dismiss(move);
      } else if (draft && (draft.omitted || !draft.caption || instructions !== draft.caption.text)) {
        const choice = await this.confirmDraft({
          title: t.draftPartialTitle, body: t.draftOmitted, discard: t.draftPreviewOnly,
        });
        if (!choice) return;
      }
      const usage = !unchanged && this.host.usage?.();
      if (caption && usage && usage.ambiguous) throw new CaptionDestinationChanged();
      let scope: EditScope = 'everywhere';
      const redacting = hasNewRedactions(this.frames, this.session.hasReplacement);
      if (usage && (usage.ambiguous || editScopes(usage).length > 1 || (redacting && usage.total > 1))) {
        const choice = await new Promise<EditScope | null>((resolve) => {
          this.scopePrompt = new ScopeModal(this.app, this.t, usage, redacting, resolve);
          this.scopePrompt.open();
        });
        this.scopePrompt = null;
        if (!this.opened) return;
        if (!choice) {
          this.showHint();
          return;
        }
        scope = choice;
      }
      this.status.setText(this.t.saving);
      const { state, shot: { image: { width, height } } } = this.session.frame;
      await this.host.save(this.session.edited(), unchanged, scope, caption);
      this.host.preferences.rememberLayout(state, { width, height });
      this.dismiss(move);
    } catch (error) {
      console.error('Editable Screenshots: save did not complete', error);
      const reason = error instanceof CaptionInsertFailed ? this.t.captionInsertFailed
        : error instanceof ComparisonChanged ? this.t.comparisonChanged
        : error instanceof CaptionDestinationChanged ? this.t.captionChanged
        : error instanceof EmbedChanged ? this.t.usageAmbiguous
        : error instanceof PasteDestinationChanged ? this.t.pasteDestinationChanged
        : error instanceof StoreError && error.kind === 'changed' ? this.t.replacementChanged
        : error instanceof StoreError && error.kind === 'marks-conflict' ? this.t.replacementMarksConflict
        : error instanceof StoreError && error.kind === 'transparency' ? this.t.jpegMargins
        : error instanceof StoreError && error.kind === 'canvas-size' ? this.t.canvasTooLarge
        : error instanceof StoreError && error.kind === 'unsupported' ? this.t.unsupportedFormat : null;
      this.status.setText(reason ?? this.t.saveFailedStatus);
      new Notice(reason ?? this.t.saveFailed);
    } finally {
      this.saving = false;
      if (this.opened) {
        this.surface.contentEl.inert = false;
        this.updateControls();
        if (focused && this.toolbar.instructions.root.contains(focused)) focused.focus();
        else this.stage.focus();
      }
    }
  }

  // Obsidian calls this for Escape instead of close(): Escape first ends a drag, then leaves the tool, and only then
  // closes. The ✕, a click beside the dialog and Cancel go straight to close().
  onEscapeKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    if (this.toolbar.usage?.close(true)) return;
    if (event.target === this.dimming) this.stage.focus();
    else if (this.toolbar.inPanel(event.target as Node)) this.toolbar.closePanel();
    else if (this.state && this.drag) this.onPointerCancel();
    else if (this.selection.length > 1) {
      this.selection = [];
      this.setTool('select');
    } else if (this.state && this.tool !== 'select') this.setTool('select');
    else this.close();
  }

  // Every way out of the editor except Save lands here, and asks before discarding unsaved changes.
  close(): void {
    this.leave(0);
  }

  private leave(move: GuideMove, skipping = false): void {
    if (!this.state) {
      this.surface.close();
      return;
    }
    if (this.saving || this.readingImage || this.unsavedPrompt) return;
    if (this.drag) this.onPointerCancel();
    const draft = this.toolbar.instructions.draft();
    if (!this.imageChanged() && !draft) return this.dismiss(move);
    const t = this.t;
    const insert = draft && !draft.omitted ? draft.caption : undefined;
    this.unsavedPrompt = new UnsavedModal(this.app, t, {
      title: skipping || draft ? t.unsavedBadge : t.unsavedTitle,
      body: draft ? t.draftClose(draft.note) : t.unsavedBody(this.host.name),
      warning: draft && !insert ? (draft.omitted ? t.draftOmitted : t.draftUnavailable) : undefined,
      discard: t.unsavedDiscard,
      save: skipping ? undefined : draft ? (insert ? draft.label : undefined) : t.save,
    }, (choice) => {
      this.unsavedPrompt = null;
      if (!this.opened) return;
      if (choice === 'save') void this.save(move, insert);
      else if (choice === 'discard') this.dismiss(move);
      else this.stage.focus();
    });
    this.unsavedPrompt.open();
  }

  dismiss(move: GuideMove = 0): void {
    this.guideMove = move;
    this.surface.close();
  }

  dispose(): void {
    this.opened = false;
    this.toolbar.dispose();
    this.surface.rootEl.removeEventListener('copy', this.onCopy);
    this.surface.rootEl.removeEventListener('paste', this.onPaste);
    this.surface.rootEl.removeEventListener('keydown', this.onKey);
    this.framePicker?.close();
    this.comparisonControls?.close();
    this.replacementPicker?.close();
    this.stepNumberModal?.close();
    this.marginModal?.close();
    this.labelModal?.close();
    this.magnifierModal?.close();
    this.alignment?.close();
    this.presetModal?.close();
    this.documentation?.close();
    this.unsavedPrompt?.close();
    this.scopePrompt?.close();
    if (this.frame) (this.canvas.ownerDocument.defaultView ?? window).cancelAnimationFrame(this.frame);
    this.session?.dispose();
    this.surface.contentEl.empty();
    this.host.onClosed();
    this.host.guide?.done(this.guideMove);
  }
}

function setSwatchColours(swatch: HTMLElement, { fill, ink }: { fill: string; ink?: string }): void {
  swatch.setCssProps({ '--editable-screenshots-fill': fill });
  if (ink) swatch.setCssProps({ '--editable-screenshots-ink': ink });
}

function swatchTitle(text: string, colours: { fill: string; ink?: string } | null): DocumentFragment {
  const fragment = createFragment();
  const swatch = fragment.createSpan({ cls: 'editable-screenshots-swatch', attr: { 'aria-hidden': 'true' } });
  if (colours) setSwatchColours(swatch, colours);
  else swatch.addClass('is-empty');
  fragment.appendText(text);
  return fragment;
}
