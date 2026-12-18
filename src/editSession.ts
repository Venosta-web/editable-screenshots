// The Edit session: what the Screenshot editor is changing, and its Undo history. It holds every Frame, their marks,
// the interval and which Frame is shown, and every Shot it was given, so Undo can bring back a deleted Frame.
// Nothing here touches Obsidian or the DOM: the editor draws, the session remembers.
import { appendItems, duplicateSelection, selectedItems } from './markSelection';
import type { Comparison } from './comparison';
import type { AnnotationLayout } from './annotationPresets';
import { sides, type Margins } from './margins';
import { cropOf, markVisible, shotUnit, stepNumbers, type Annotations, type Item, type Rect, type StepMark } from './marks';
import type { InstructionStep, StepDraft } from './instructions';
import { RedactionReview, transferAnnotations } from './replacement';
import { firstStepNumbers } from './sequence';
import { isStartingNumber, numbering } from './stepNumbering';
import { orderedMarks, type StepChange } from './stepOrder';
import type { EditedFrame, EditedScreenshot, LoadedScreenshot, Shot, StillTarget } from './store/store';

/** A change made a little at a time, such as a drag or a run of arrow keys: undone in one step. */
export interface Gesture {
  /** Makes the change one Undo step, if anything changed since it began. Returns whether it did. */
  end(): boolean;
  /** Puts back what was there when it began. Leaves Undo and Redo as they were. */
  cancel(): void;
}

interface Snapshot {
  comparison?: Comparison;
  frames: [number, Annotations][];
  /** Indexes of pasted marks and Text areas per Frame. These stay in the editor's history. */
  pasted: number[][];
  startingNumber: number;
  interval: number;
  current: number;
}

// Geometry is restored from JSON. Keep the same live draft references when a marker
// comes back, including text typed after a move. Text fields own their own Undo.
interface HistoryEntry {
  snapshot: string;
  drafts: StepDraft[][];
}

function sameMargins(a?: Margins, b?: Margins | null): boolean {
  return a?.fill === b?.fill && sides.every((side) => a?.[side] === b?.[side]);
}

export class EditSession {
  private list: EditedFrame[] = [];
  private shown = 0;
  private wait: number;
  private start: number;
  private pair?: Comparison;
  private history: HistoryEntry[] = [];
  /** States undone since the last change, for Redo. */
  private future: HistoryEntry[] = [];
  private readonly drafts = new WeakMap<StepMark, StepDraft>();
  /** Every Shot the session has held, by key, so a snapshot can name it. */
  private readonly held = new Map<number, Shot>();
  // Redacting on Save can replace a bitmap still shared by a duplicate or held for Undo.
  private readonly images = new Set<ImageBitmap>();
  private readonly keys = new WeakMap<Shot, number>();
  readonly still?: StillTarget;
  private readonly replacements = new WeakMap<Shot, RedactionReview>();
  private readonly pasted = new WeakSet<Item>();
  private readonly pasteReviews = new WeakMap<Shot, RedactionReview>();
  private readonly initial: string;
  private disposed = false;

  /**
   * Takes over the loaded Frames: their images are the session's to close. `copyFrame` makes the copy Duplicate adds:
   * the store's, so saving gives it an Original of its own.
   */
  constructor(loaded: LoadedScreenshot, private readonly copyFrame: (shot: Shot) => Shot) {
    this.still = loaded.still;
    this.pair = structuredClone(loaded.comparison);
    this.list = loaded.frames.map((shot) => ({ shot: this.hold(shot), state: shot.state }));
    this.wait = loaded.interval;
    this.start = loaded.startingNumber ?? 1;
    this.initial = this.contentKey();
  }

  /** Every Frame in order, a plain Screenshot's single one included. */
  get frames(): readonly EditedFrame[] {
    return this.list;
  }

  /** The Frame being edited. Its `state` is changed in place, inside `change` or a gesture. */
  get frame(): EditedFrame {
    return this.list[this.shown]!;
  }

  get current(): number {
    return this.shown;
  }

  /** How long each Frame shows, in milliseconds. */
  get interval(): number {
    return this.wait;
  }

  get comparison(): Comparison | undefined { return this.pair; }

  setLayout(layout: Comparison['layout']): void {
    if (this.pair) this.change(() => { this.pair!.layout = layout; });
  }

  setCaption(value: string): void {
    if (this.pair) this.change(() => { this.pair!.captions[this.shown] = value; });
  }

  /** What saving would write differs from what was loaded. */
  get dirty(): boolean {
    return this.contentKey() !== this.initial;
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Only a saved still has a target to replace. Drafts and sequences keep their usual paste behaviour. */
  get canReplace(): boolean {
    return !this.disposed && !!this.still && this.list.length === 1;
  }

  /** Takes ownership only on success. Undo restores the previous capture and all its unsaved edits. */
  replace(shot: Shot, bounds?: Rect): boolean {
    if (!this.canReplace) return false;
    const { state, missing } = transferAnnotations(this.frame.state, this.frame.shot.image, shot.image, bounds);
    if (missing) return false;
    for (const [i, mark] of this.frame.state.marks.entries()) {
      const transferred = state.marks[i];
      if (mark.type === 'step' && transferred?.type === 'step') this.drafts.set(transferred, this.draftFor(mark));
    }
    this.replacements.set(shot, new RedactionReview(state));
    this.change(() => { this.list[0] = { shot: this.hold(shot), state }; });
    return true;
  }

  get pastedItems(): Item[] {
    const { marks, textAreas } = this.frame.state;
    return [...marks, ...textAreas].filter((item) => this.pasted.has(item));
  }

  /** Scale from the full source image. Refuse the whole operation if any component would be lost. */
  applyLayout(layout: AnnotationLayout): Item[] | null {
    const { state, missing } = transferAnnotations(layout.state, layout, this.frame.shot.image);
    if (missing) return null;
    const items = [...state.marks, ...state.textAreas];
    this.paste(items, state.crop, state.margins);
    return items;
  }

  /** The clipboard or layout has already made fresh copies in this Frame's coordinates. */
  paste(items: Item[], crop: Rect | null = null, margins?: Margins): void {
    const current = this.frame.state.crop;
    const sameCrop = crop && current && current.x === crop.x && current.y === crop.y && current.w === crop.w && current.h === crop.h;
    if (!items.length && (!crop || sameCrop) && (!margins || sameMargins(this.frame.state.margins, margins))) return;
    this.change(() => {
      if (crop) this.frame.state.crop = crop;
      if (margins) this.frame.state.margins = margins;
      appendItems(this.frame.state, items);
      for (const item of items) this.pasted.add(item);
      // Even a new paste at exactly the same coordinates needs its own visual check.
      if (items.some((item) => item.type === 'redact')) this.pasteReviews.delete(this.frame.shot);
    });
  }

  duplicate(items: readonly Item[], view: Rect): Item[] {
    let copies: Item[] = [];
    this.change(() => {
      const { state, shot } = this.frame;
      const originals = selectedItems(state, items);
      copies = duplicateSelection(state, items, view, shotUnit(cropOf(state, shot.image).w));
      this.trackCopies(originals, copies);
    });
    return copies;
  }

  private trackCopies(originals: readonly Item[], copies: readonly Item[]): void {
    for (const [i, item] of originals.entries()) {
      const copy = copies[i]!;
      if (this.pasted.has(item)) this.pasted.add(copy);
      if (item.type === 'step' && copy.type === 'step') this.drafts.set(copy, { ...this.draftFor(item) });
    }
  }

  private draftFor(step: StepMark): StepDraft {
    let draft = this.drafts.get(step);
    if (!draft) {
      draft = { description: '', value: '' };
      this.drafts.set(step, draft);
    }
    return draft;
  }

  /** Include cropped steps when checking whether closing would discard the author's text. */
  writtenSteps(): StepDraft[] {
    const written: StepDraft[] = [];
    for (const { state } of this.list) {
      for (const mark of state.marks) {
        if (mark.type !== 'step') continue;
        const draft = this.drafts.get(mark);
        if (draft && (draft.description.trim() || draft.value.trim())) written.push(draft);
      }
    }
    return written;
  }

  /** The panel edits one Frame at a time and previews all visible steps in playback order. */
  instructionSteps(): InstructionStep[] {
    const steps: InstructionStep[] = [];
    let next = this.start;
    for (const [frame, { state, shot }] of this.list.entries()) {
      const crop = cropOf(state, shot.image);
      const numbers = stepNumbers(state.marks, next);
      for (const [step, number] of numbers) {
        if (step.type === 'step' && markVisible(step, crop, state.margins)) {
          steps.push({ frame, number, step, draft: this.draftFor(step) });
        }
      }
      next += numbers.size;
    }
    return steps;
  }

  get hasReplacement(): boolean {
    return this.list.some(({ shot }) => this.replacements.has(shot));
  }

  get replacing(): boolean {
    return this.replacements.has(this.frame.shot);
  }

  private reviewFor({ shot, state }: EditedFrame): RedactionReview | undefined {
    if (!state.marks.some((mark) => mark.type === 'redact' && this.pasted.has(mark))) return this.replacements.get(shot);
    let review = this.pasteReviews.get(shot);
    if (!review) {
      review = new RedactionReview(state);
      this.pasteReviews.set(shot, review);
    }
    return review;
  }

  get preview(): RedactionReview | undefined {
    return this.reviewFor(this.frame);
  }

  get uncheckedFrame(): number {
    return this.list.findIndex((frame) => this.reviewFor(frame)?.confirmed(frame.state) === false);
  }

  /** Makes a Frame the one being edited. Not a change: Undo history and unsaved changes span every Frame. */
  show(index: number): void {
    this.shown = Math.min(Math.max(index, 0), this.list.length - 1);
  }

  /** Runs a change to the current Frame's marks, or anything else in the session, as one Undo step. */
  change(fn: () => void): void {
    this.record(this.snapshot());
    fn();
  }

  begin(): Gesture {
    const before = this.snapshot();
    let open = true;
    return {
      end: () => {
        if (!open) return false;
        open = false;
        if (this.contentKey() === contentOf(before)) return false;
        this.record(before);
        return true;
      },
      cancel: () => {
        if (!open) return;
        open = false;
        if (this.contentKey() !== contentOf(before)) this.restore(before);
      },
    };
  }

  /** Goes back one step, to the Frame it was made on. Returns whether there was one; the caller draws again. */
  undo(): boolean {
    const before = this.history.pop();
    if (before === undefined) return false;
    this.future.push(this.snapshot(currentOf(before)));
    this.restore(before);
    return true;
  }

  redo(): boolean {
    const after = this.future.pop();
    if (after === undefined) return false;
    this.history.push(this.snapshot(currentOf(after)));
    this.restore(after);
    return true;
  }

  setInterval(interval: number): void {
    if (!this.pair && interval !== this.wait) this.change(() => { this.wait = interval; });
  }

  get startingNumber(): number { return this.start; }

  setStartingNumber(value: number): void {
    if (isStartingNumber(value) && value !== this.start) this.change(() => { this.start = value; });
  }

  setMargins(margins: Margins | null): boolean {
    const { state } = this.frame;
    if (sameMargins(state.margins, margins)) return false;
    this.change(() => {
      if (margins) state.margins = { ...margins };
      else delete state.margins;
    });
    return true;
  }

  orderSteps(change: StepChange): boolean {
    const { state, shot } = this.frame;
    const ordered = orderedMarks(state, shot.image, change);
    if (!ordered) return false;
    this.change(() => { state.marks = ordered; });
    return true;
  }

  /** Moves a Frame and shows it. False when it would not move. */
  moveFrame(from: number, to: number): boolean {
    if (this.pair || from === to || to < 0 || to >= this.list.length || !this.list[from]) return false;
    this.change(() => {
      const [frame] = this.list.splice(from, 1);
      this.list.splice(to, 0, frame!);
    });
    this.show(to);
    return true;
  }

  /** Adds a copy after a Frame, with the same Original and its own copy of the marks, and shows it. */
  duplicateFrame(index: number): void {
    if (this.pair) return;
    const frame = this.list[index];
    if (!frame) return;
    const shot = this.hold(this.copyFrame(frame.shot));
    const state = structuredClone(frame.state);
    if (this.replacements.has(frame.shot)) this.replacements.set(shot, new RedactionReview(state));
    this.trackCopies(frame.state.marks, state.marks);
    this.trackCopies(frame.state.textAreas, state.textAreas);
    this.change(() => this.list.splice(index + 1, 0, { shot, state }));
    this.show(index + 1);
  }

  /** Deletes a Frame, but never the last one. False when nothing was deleted. */
  deleteFrame(index: number): boolean {
    if (this.pair || this.list.length < 2 || !this.list[index]) return false;
    this.change(() => this.list.splice(index, 1));
    this.show(Math.min(index, this.list.length - 1));
    return true;
  }

  /** Adds new Frames after the current one and shows the first. Their images are the session's to close. */
  insertFrames(shots: Shot[]): void {
    if (this.pair || !shots.length) return;
    const frames = shots.map((shot) => ({ shot: this.hold(shot), state: shot.state }));
    const index = this.shown + 1;
    this.change(() => this.list.splice(index, 0, ...frames));
    this.show(index);
  }

  /** The Fingerprints of the Note images the Frames were made from (ADR 0018). */
  takenFingerprints(): Set<string> {
    return new Set(this.list.flatMap(({ shot }) => (shot.source ? [shot.source] : [])));
  }

  /** The Note images that would make new Frames: none already a Frame, and identical ones only once. */
  newImages<T extends { fingerprint: string }>(images: T[]): T[] {
    const seen = this.takenFingerprints();
    return images.filter(({ fingerprint }) => !seen.has(fingerprint) && Boolean(seen.add(fingerprint)));
  }

  /** The number of a Frame's first Step marker: numbering continues across Frames. */
  firstStep(index = this.shown): number {
    return firstStepNumbers(this.list.map((frame) => frame.state), this.start)[index] ?? this.start;
  }

  /** What saving writes: the Frames in order and the interval. */
  edited(): EditedScreenshot {
    if (this.uncheckedFrame !== -1) throw new Error('Review transferred Redactions before saving');
    for (const { shot } of this.list) this.images.add(shot.image);
    const frames = this.list.map(({ shot, state }) => ({ shot, state: structuredClone(state) }));
    const edited: EditedScreenshot = { frames, interval: this.wait, ...numbering(this.start) };
    if (this.pair) edited.comparison = structuredClone(this.pair);
    if (this.hasReplacement) edited.replacement = this.still;
    return edited;
  }

  /** Closes every image the session held, once each: a duplicate shares its image. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const shot of this.held.values()) this.images.add(shot.image);
    for (const image of this.images) image.close();
    this.images.clear();
  }

  private hold(shot: Shot): Shot {
    if (!this.keys.has(shot)) {
      const key = this.held.size + 1;
      this.held.set(key, shot);
      this.keys.set(shot, key);
    }
    return shot;
  }

  private record(before: HistoryEntry): void {
    this.history.push(before);
    this.future = [];
  }

  // What saving would write, but not which Frame is shown.
  private contentKey(): string {
    return JSON.stringify(this.content());
  }

  private content(): Pick<Snapshot, 'frames' | 'interval' | 'startingNumber' | 'comparison'> {
    return { frames: this.list.map(({ shot, state }) => [this.keys.get(shot)!, state]), interval: this.wait, startingNumber: this.start, comparison: this.pair };
  }

  // For Undo: the content, and the Frame shown, so undoing a change goes back to the Frame it was made on. Undo and
  // Redo keep the Frame of the step they cross, so Redo too shows the Frame the change was made on.
  private snapshot(current = this.shown): HistoryEntry {
    const pasted = this.list.map(({ state }) => [...state.marks, ...state.textAreas].flatMap((item, i) => this.pasted.has(item) ? [i] : []));
    const drafts = this.list.map(({ state }) => state.marks.filter((mark) => mark.type === 'step').map((step) => this.draftFor(step)));
    return { snapshot: JSON.stringify({ ...this.content(), current, pasted }), drafts };
  }

  private restore({ snapshot, drafts }: HistoryEntry): void {
    const { frames, interval, startingNumber, current, pasted, comparison } = JSON.parse(snapshot) as Snapshot;
    this.pair = comparison;
    this.list = frames.map(([key, state], index) => {
      const items = [...state.marks, ...state.textAreas];
      for (const i of pasted[index]!) this.pasted.add(items[i]!);
      let step = 0;
      for (const mark of state.marks) if (mark.type === 'step') this.drafts.set(mark, drafts[index]![step++]!);
      return { shot: this.held.get(key)!, state };
    });
    this.wait = interval;
    this.start = startingNumber;
    this.show(current);
  }
}

function currentOf({ snapshot }: HistoryEntry): number {
  return (JSON.parse(snapshot) as Snapshot).current;
}

// The content part of a snapshot, in the same form `contentKey` gives.
function contentOf({ snapshot }: HistoryEntry): string {
  const { frames, interval, startingNumber, comparison } = JSON.parse(snapshot) as Snapshot;
  return JSON.stringify({ frames, interval, startingNumber, comparison });
}
