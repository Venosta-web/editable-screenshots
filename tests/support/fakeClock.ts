// A clock that moves only when a test advances it, running the timers that come due in order.
import type { Clock } from '../../src/store/pairing';

export class FakeClock implements Clock {
  private time = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; run: () => void }>();

  now(): number {
    return this.time;
  }

  setTimeout(run: () => void, delay: number): number {
    const handle = this.next++;
    this.timers.set(handle, { at: this.time + delay, run });
    return handle;
  }

  clearTimeout(handle: number): void {
    this.timers.delete(handle);
  }

  advance(milliseconds: number): void {
    this.time += milliseconds;
    const due = [...this.timers].filter(([, timer]) => timer.at <= this.time).sort(([, a], [, b]) => a.at - b.at);
    for (const [handle, timer] of due) {
      this.timers.delete(handle);
      timer.run();
    }
  }
}
