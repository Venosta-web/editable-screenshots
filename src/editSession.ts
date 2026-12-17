// The Edit session: what the Screenshot editor is changing, and its Undo history. It holds every Frame, their marks,
// the interval and which Frame is shown, and every Shot it was given, so Undo can bring back a deleted Frame.
// Nothing here touches Obsidian or the DOM: the editor draws, the session remembers.
import type { Annotations, Rect } from './marks';
import { ReplacementReview, transferAnnotations } from './replacement';
import { firstStepNumbers } from './sequence';
import type { EditedFrame, EditedScreenshot, LoadedScreenshot, Shot, StillTarget } from './store/store';

/** A change made a little at a time, such as a drag or a run of arrow keys: undone in one step. */
export interface Gesture {
  /** Makes the change one Undo step, if anything changed since it began. Returns whether it did. */
  end(): boolean;
  /** Puts back what was there when it began. Leaves Undo and Redo as they were. */
  cancel(): void;
}

interface Snapshot {
  frames: [number, Annotations][];
  interval: number;
  current: number;
}

export class EditSession {
  private list: EditedFrame[] = [];
  private shown = 0;
  private wait: number;
  private history: string[] = [];
  /** States undone since the last change, for Redo. */
  private future: string[] = [];
  /** Every Shot the session has held, by key, so a snapshot can name it. */
  private readonly held = new Map<number, Shot>();
  // Redacting on Save can replace a bitmap still shared by a duplicate or held for Undo.
  private readonly images = new Set<ImageBitmap>();
  private readonly keys = new WeakMap<Shot, number>();
  readonly still?: StillTarget;
  private readonly replacements = new WeakMap<Shot, ReplacementReview>();
  private readonly initial: string;
  private disposed = false;

  /**
   * Takes over the loaded Frames: their images are the session's to close. `copyFrame` makes the copy Duplicate adds:
   * the store's, so saving gives it an Original of its own.
   */
  constructor(loaded: LoadedScreenshot, private readonly copyFrame: (shot: Shot) => Shot) {
    this.still = loaded.still;
    this.list = loaded.frames.map((shot) => ({ shot: this.hold(shot), state: shot.state }));
    this.wait = loaded.interval;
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
    this.replacements.set(shot, new ReplacementReview(state));
    this.change(() => { this.list[0] = { shot: this.hold(shot), state }; });
    return true;
  }

  get preview(): ReplacementReview | undefined {
    return this.replacements.get(this.frame.shot);
  }

  get uncheckedFrame(): number {
    return this.list.findIndex(({ shot, state }) => this.replacements.get(shot)?.confirmed(state) === false);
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
    if (interval !== this.wait) this.change(() => { this.wait = interval; });
  }

  /** Moves a Frame and shows it. False when it would not move. */
  moveFrame(from: number, to: number): boolean {
    if (from === to || to < 0 || to >= this.list.length || !this.list[from]) return false;
    this.change(() => {
      const [frame] = this.list.splice(from, 1);
      this.list.splice(to, 0, frame!);
    });
    this.show(to);
    return true;
  }

  /** Adds a copy after a Frame, with the same Original and its own copy of the marks, and shows it. */
  duplicateFrame(index: number): void {
    const frame = this.list[index];
    if (!frame) return;
    const shot = this.hold(this.copyFrame(frame.shot));
    const state = structuredClone(frame.state);
    if (this.replacements.has(frame.shot)) this.replacements.set(shot, new ReplacementReview(state));
    this.change(() => this.list.splice(index + 1, 0, { shot, state }));
    this.show(index + 1);
  }

  /** Deletes a Frame, but never the last one. False when nothing was deleted. */
  deleteFrame(index: number): boolean {
    if (this.list.length < 2 || !this.list[index]) return false;
    this.change(() => this.list.splice(index, 1));
    this.show(Math.min(index, this.list.length - 1));
    return true;
  }

  /** Adds new Frames after the current one and shows the first. Their images are the session's to close. */
  insertFrames(shots: Shot[]): void {
    if (!shots.length) return;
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
    return firstStepNumbers(this.list.map((frame) => frame.state))[index] ?? 1;
  }

  /** What saving writes: the Frames in order and the interval. */
  edited(): EditedScreenshot {
    if (this.uncheckedFrame !== -1) throw new Error('Review transferred Redactions before saving');
    for (const { shot } of this.list) this.images.add(shot.image);
    const frames = this.list.map(({ shot, state }) => ({ shot, state: structuredClone(state) }));
    const edited: EditedScreenshot = { frames, interval: this.wait };
    if (this.list.some(({ shot }) => this.replacements.has(shot))) edited.replacement = this.still;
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

  private record(before: string): void {
    this.history.push(before);
    this.future = [];
  }

  // What saving would write, but not which Frame is shown.
  private contentKey(): string {
    return JSON.stringify(this.content());
  }

  private content(): Omit<Snapshot, 'current'> {
    return { frames: this.list.map(({ shot, state }) => [this.keys.get(shot)!, state]), interval: this.wait };
  }

  // For Undo: the content, and the Frame shown, so undoing a change goes back to the Frame it was made on. Undo and
  // Redo keep the Frame of the step they cross, so Redo too shows the Frame the change was made on.
  private snapshot(current = this.shown): string {
    return JSON.stringify({ ...this.content(), current });
  }

  private restore(snapshot: string): void {
    const { frames, interval, current } = JSON.parse(snapshot) as Snapshot;
    this.list = frames.map(([key, state]) => ({ shot: this.held.get(key)!, state }));
    this.wait = interval;
    this.show(current);
  }
}

function currentOf(snapshot: string): number {
  return (JSON.parse(snapshot) as Snapshot).current;
}

// The content part of a snapshot, in the same form `contentKey` gives.
function contentOf(snapshot: string): string {
  const { frames, interval } = JSON.parse(snapshot) as Snapshot;
  return JSON.stringify({ frames, interval });
}
