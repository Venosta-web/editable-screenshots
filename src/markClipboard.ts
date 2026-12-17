import { moveMark, type Annotations, type Item, type Rect } from './marks';
import { selectedItems } from './markSelection';

const format = 'application/x-editable-screenshots-marks';

/** One clipboard per open vault. Only an opaque reference travels through the system clipboard.
 * The snapshot holds no capture, file path, live mark references or Redaction confirmations. */
export class MarkClipboard {
  private entry?: { token: string; items: Item[]; menu: boolean };

  get available(): boolean { return !!this.entry; }

  private snapshot(state: Annotations, selection: readonly Item[]) {
    const items = structuredClone(selectedItems(state, selection));
    // Measure pixel positions from the top left of the visible Screenshot.
    if (state.crop) for (const item of items) moveMark(item, -state.crop.x, -state.crop.y);
    const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
    return { token, items };
  }

  copy(state: Annotations, selection: readonly Item[], data: Pick<DataTransfer, 'setData'>): void {
    const entry = this.snapshot(state, selection);
    data.setData(format, entry.token);
    this.entry = { ...entry, menu: false };
  }

  /** Clipboard.write's web custom formats are unavailable to Chromium's native paste event.
   * From a menu use a standard HTML fragment with just the reference and no visible text. */
  async copyFromMenu(state: Annotations, selection: readonly Item[], clipboard: Pick<Clipboard, 'write'>): Promise<void> {
    const { token, items } = this.snapshot(state, selection);
    const marker = `<span data-editable-screenshots="${token}"></span>`;
    const blob = new Blob([marker], { type: 'text/html' });
    await clipboard.write([new ClipboardItem({ 'text/html': blob })]);
    this.entry = { token: marker, items, menu: true };
  }

  matches(data: Pick<DataTransfer, 'getData'> | null): boolean {
    if (!this.entry || !data) return false;
    return this.entry.menu ? data.getData('text/html').includes(this.entry.token) : data.getData(format) === this.entry.token;
  }

  /** Each destination and each repeated paste owns an independent copy. */
  read(crop: Rect | null): Item[] {
    const items = structuredClone(this.entry?.items ?? []);
    if (crop) for (const item of items) moveMark(item, crop.x, crop.y);
    return items;
  }
}
