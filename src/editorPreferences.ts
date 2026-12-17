// Workspace choices stay in Obsidian's vault-specific local storage on this device (ADR 0026).
// An editor tab can share them with the modal without sharing a Screenshot or its Undo history.
import { tools, type ToolId } from './keys';

const storageKey = 'editable-screenshots-editor';
const defaultPins: ToolId[] = ['select', 'step', 'arrow', 'highlight', 'redact', 'crop'];
const recentLimit = 3;

interface DeviceStorage {
  loadLocalStorage(key: string): unknown;
  saveLocalStorage(key: string, value: unknown): void;
}

interface Layout {
  pinned: ToolId[];
  recent: ToolId[];
  panelOpen: boolean;
  labels: boolean;
}

function toolList(value: unknown, fallback: ToolId[]): ToolId[] {
  if (!Array.isArray(value)) return fallback;
  const known = value.filter((id): id is ToolId => tools.some((tool) => tool.id === id));
  return value.length && !known.length ? fallback : [...new Set(known)];
}

export class EditorPreferences {
  private layout: Layout;
  private storage?: DeviceStorage;

  constructor(storage: DeviceStorage) {
    let data: unknown;
    try {
      data = storage.loadLocalStorage(storageKey);
      this.storage = storage;
    } catch (error) {
      console.warn('Editable Screenshots: could not read local editor preferences', error);
    }
    const saved = (data && typeof data === 'object' ? data : {}) as Partial<Layout>;
    this.layout = {
      pinned: toolList(saved.pinned, defaultPins),
      recent: toolList(saved.recent, []).slice(0, recentLimit),
      panelOpen: saved.panelOpen === true,
      labels: saved.labels !== false,
    };
  }

  get pinned(): readonly ToolId[] { return this.layout.pinned; }
  get recent(): readonly ToolId[] { return this.layout.recent; }
  get panelOpen(): boolean { return this.layout.panelOpen; }
  get labels(): boolean { return this.layout.labels; }

  private update(change: Partial<Layout>): void {
    this.layout = { ...this.layout, ...change };
    try {
      this.storage?.saveLocalStorage(storageKey, this.layout);
    } catch (error) {
      // Local storage can be full. Keep editing with this session's choices.
      this.storage = undefined;
      console.warn('Editable Screenshots: could not save local editor preferences', error);
    }
  }

  togglePin(id: ToolId): void {
    const { pinned } = this.layout;
    this.update({ pinned: pinned.includes(id) ? pinned.filter((tool) => tool !== id) : [...pinned, id] });
  }

  setPanel(panelOpen: boolean): void {
    if (panelOpen !== this.panelOpen) this.update({ panelOpen });
  }

  setLabels(labels: boolean): void {
    if (labels !== this.labels) this.update({ labels });
  }

  resetToolbar(): void {
    this.update({ pinned: defaultPins, labels: true });
  }

  /** Remember deliberate tool choices. Opening or reviewing an image doesn't reorder the list. */
  remember(id: ToolId): void {
    if (id === this.recent[0]) return;
    this.update({ recent: [id, ...this.recent.filter((tool) => tool !== id)].slice(0, recentLimit) });
  }

  /** Text recognition can be temporarily disabled without losing its place in either list. */
  drawingTool(textAreas: boolean): ToolId {
    return this.recent.find((id) => id !== 'select' && id !== 'crop' && (id !== 'text' || textAreas)) ?? 'highlight';
  }
}
