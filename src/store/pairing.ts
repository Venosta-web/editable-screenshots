// Original pairing: keeps a Screenshot's Original with it as the vault reports Screenshots renamed, deleted and
// created (ADR 0002). Obsidian reports a rename done outside it as a delete and a create, in either order, so the
// Original of a deleted Screenshot waits a grace period for its bytes to appear under another name before it goes to
// the trash.
import type { ScreenshotStore } from './store';

/** Time, and timers that can be cancelled. */
export interface Clock {
  now(): number;
  setTimeout(run: () => void, delay: number): number;
  clearTimeout(handle: number): void;
}

export interface PairingOptions {
  store: ScreenshotStore;
  clock: Clock;
  /** Whether a vault event for this path comes from the store itself. */
  isOwnChange(path: string): boolean;
  /** An Original could not follow its Screenshot to `path`. */
  onMoveFailed(path: string, error: unknown): void;
  /** How long the Original of a deleted Screenshot waits, in milliseconds. */
  grace?: number;
}

interface HeldOriginal {
  /** The Fingerprint its Screenshot was saved with; null for marks saved before Fingerprints existed. */
  fingerprint: string | null;
  timer: number;
}

const defaultGrace = 5000;

export class OriginalPairing {
  private readonly store: ScreenshotStore;
  private readonly clock: Clock;
  private readonly grace: number;
  // Originals of deleted Screenshots, by the Screenshot's old path, waiting for it to reappear.
  private readonly held = new Map<string, HeldOriginal>();
  // Screenshots that appeared lately, by path, with the time they appeared: a create may be reported before its delete.
  private readonly recentCreates = new Map<string, number>();
  // Events are handled one at a time, in the order they arrive.
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(private readonly options: PairingOptions) {
    this.store = options.store;
    this.clock = options.clock;
    this.grace = options.grace ?? defaultGrace;
  }

  /** A file was renamed inside Obsidian: the Original of a Screenshot follows it at once. */
  renamed(oldPath: string, newPath: string): void {
    if (!this.store.isScreenshot(newPath) || !this.store.isScreenshot(oldPath) || this.options.isOwnChange(newPath)) return;
    this.enqueue(() => this.move(oldPath, newPath));
  }

  /** A file was deleted, or renamed outside Obsidian: the Original of a Screenshot waits before going to the trash. */
  deleted(path: string): void {
    if (!this.store.isScreenshot(path) || this.options.isOwnChange(path)) return;
    this.enqueue(() => this.hold(path));
  }

  /** A file appeared. Report creates only once the vault has loaded, when Obsidian reports every file as created. */
  created(path: string): void {
    if (!this.store.isScreenshot(path) || this.options.isOwnChange(path)) return;
    const now = this.clock.now();
    for (const [created, time] of this.recentCreates) if (now - time > this.grace) this.recentCreates.delete(created);
    this.recentCreates.set(path, now);
    this.enqueue(() => this.claim(path));
  }

  /** Resolves once every event reported so far has been handled. */
  idle(): Promise<void> {
    return this.queue;
  }

  /** Stops waiting. A held Original stays where it is; pairing by Fingerprint still finds it later. */
  dispose(): void {
    this.disposed = true;
    for (const { timer } of this.held.values()) this.clock.clearTimeout(timer);
    this.held.clear();
    this.recentCreates.clear();
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      if (this.disposed) return;
      try {
        await task();
      } catch (error) {
        console.error('Editable Screenshots: an Original could not be kept with its Screenshot', error);
      }
    });
  }

  private async hold(path: string): Promise<void> {
    const saved = await this.store.savedFingerprint(path);
    const fingerprint = saved ? saved.fingerprint : (await this.store.details.read(path)).fingerprint;
    if (fingerprint === undefined) return;
    // Its create may already have been reported.
    if (fingerprint) {
      for (const [created, time] of this.recentCreates) {
        if (created === path || this.clock.now() - time > this.grace) continue;
        if (await this.store.hasOriginal(created) || await this.store.screenshotFingerprint(created) !== fingerprint) continue;
        this.recentCreates.delete(created);
        await this.move(path, created);
        return;
      }
    }
    const timer = this.clock.setTimeout(() => this.enqueue(() => this.expire(path, timer)), this.grace);
    this.held.set(path, { fingerprint, timer });
  }

  private async expire(path: string, timer: number): Promise<void> {
    if (this.held.get(path)?.timer !== timer) return;
    this.held.delete(path);
    // Back under the same name, as after a Git checkout: nothing to throw away.
    if (await this.store.screenshotFingerprint(path) !== null) return;
    await this.store.trashOriginal(path, true);
  }

  // A new Screenshot whose bytes match a held Original is the same Screenshot under another name.
  private async claim(path: string): Promise<void> {
    const same = this.held.get(path);
    if (same) {
      this.clock.clearTimeout(same.timer);
      this.held.delete(path);
      return;
    }
    if (!this.held.size || await this.store.hasOriginal(path)) return;
    const fingerprint = await this.store.screenshotFingerprint(path);
    if (fingerprint === null) return;
    for (const [from, held] of this.held) {
      if (held.fingerprint !== fingerprint) continue;
      this.clock.clearTimeout(held.timer);
      this.held.delete(from);
      this.recentCreates.delete(path);
      await this.move(from, path);
      return;
    }
  }

  private async move(from: string, to: string): Promise<void> {
    try {
      await this.store.moveOriginal(from, to);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved', error);
      this.options.onMoveFailed(to, error);
    }
  }
}
