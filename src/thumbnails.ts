/** Only visible rows queue a read. Keep at most one full-size decode and a few small previews. */
export class Thumbnails<T> {
  private readonly cache = new Map<string, T>();
  private readonly visible = new Map<string, (image: T | null) => void>();
  private running = false;

  constructor(private readonly read: (path: string) => Promise<T>, private readonly capacity = 48) {}

  show(path: string, draw: (image: T | null) => void): void {
    const cached = this.cache.get(path);
    if (cached !== undefined) {
      this.cache.delete(path);
      this.cache.set(path, cached);
      draw(cached);
    } else {
      this.visible.set(path, draw);
      if (!this.running) void this.load();
    }
  }

  hide(path: string): void {
    this.visible.delete(path);
  }

  invalidate(path: string): void {
    this.hide(path);
    this.cache.delete(path);
  }

  stop(): void {
    this.visible.clear();
  }

  clear(): void {
    this.stop();
    this.cache.clear();
  }

  private async load(): Promise<void> {
    this.running = true;
    try {
      while (this.visible.size) {
        const [path, draw] = this.visible.entries().next().value!;
        const image = await this.read(path).catch(() => null);
        // A search, scroll or file change can retire this particular row mid-decode.
        if (this.visible.get(path) !== draw) continue;
        this.visible.delete(path);
        if (image !== null) {
          this.cache.set(path, image);
          if (this.cache.size > this.capacity) this.cache.delete(this.cache.keys().next().value!);
        }
        draw(image);
      }
    } finally {
      this.running = false;
    }
  }
}
