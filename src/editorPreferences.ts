// Workspace choices stay in Obsidian's vault-specific local storage on this device (ADR 0026).
// An editor tab can share them with the modal without sharing a Screenshot or its Undo history.
import { duplicateCode, shortcutId, tools, toolsWithShortcuts, type Tool, type ToolId, type ToolShortcuts } from './keys';
import { layoutOf, readLayout, type AnnotationLayout } from './annotationPresets';
import type { Annotations, Size } from './marks';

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
  shortcuts: ToolShortcuts;
  lastCrop?: AnnotationLayout;
  lastRedactions?: AnnotationLayout;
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
    const shortcuts: ToolShortcuts = {};
    for (const { id } of tools) {
      const value = saved.shortcuts?.[id];
      if (id !== 'select' && typeof value === 'string') shortcuts[id] = value;
    }
    // Older layouts could already assign the new Extract text shortcut to a different tool.
    if (shortcuts.extract === undefined && Object.values(shortcuts).includes('Shift+KeyT')) shortcuts.extract = '';
    this.layout = {
      pinned: toolList(saved.pinned, defaultPins),
      recent: toolList(saved.recent, []).slice(0, recentLimit),
      panelOpen: saved.panelOpen === true,
      labels: saved.labels !== false,
      shortcuts: toolsWithShortcuts(shortcuts) ? shortcuts : {},
    };
    const crop = readLayout(saved.lastCrop);
    const masks = readLayout(saved.lastRedactions);
    if (crop?.state.crop) this.layout.lastCrop = layoutOf(crop.state, crop, ['crop']);
    if (masks?.state.marks.some(({ type }) => type === 'redact')) {
      this.layout.lastRedactions = layoutOf(masks.state, masks, ['redact']);
    }
  }

  get pinned(): readonly ToolId[] { return this.layout.pinned; }
  get recent(): readonly ToolId[] { return this.layout.recent; }
  get panelOpen(): boolean { return this.layout.panelOpen; }
  get labels(): boolean { return this.layout.labels; }
  get lastCrop(): AnnotationLayout | undefined { return this.layout.lastCrop; }
  get lastRedactions(): AnnotationLayout | undefined { return this.layout.lastRedactions; }
  get tools(): Tool[] { return toolsWithShortcuts(this.layout.shortcuts)!; }
  get duplicateShortcut(): string | null {
    return Object.values(this.layout.shortcuts).includes(duplicateCode) ? null : duplicateCode;
  }

  setShortcut(id: ToolId, value: string): boolean {
    const tool = tools.find((candidate) => candidate.id === id);
    if (!tool || id === 'select' || value === duplicateCode) return false;
    const shortcuts = { ...this.layout.shortcuts };
    if (value === shortcutId(tool)) delete shortcuts[id];
    else shortcuts[id] = value;
    // Validate the full set, including the Text recognition tool while recognition is disabled.
    if (!toolsWithShortcuts(shortcuts)) return false;
    this.update({ shortcuts });
    return true;
  }

  resetShortcuts(): void {
    this.update({ shortcuts: {} });
  }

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

  /** Remember each component independently, only after the image has been saved. */
  rememberLayout(state: Annotations, image: Size): void {
    const change: Partial<Layout> = {};
    if (state.crop) change.lastCrop = layoutOf(state, image, ['crop']);
    if (state.marks.some(({ type }) => type === 'redact')) change.lastRedactions = layoutOf(state, image, ['redact']);
    if (change.lastCrop || change.lastRedactions) this.update(change);
  }

  /** Remember deliberate tool choices. Opening or reviewing an image doesn't reorder the list. */
  remember(id: ToolId): void {
    if (id === this.recent[0]) return;
    this.update({ recent: [id, ...this.recent.filter((tool) => tool !== id)].slice(0, recentLimit) });
  }

  /** Text recognition can be temporarily disabled without losing its place in either list. */
  drawingTool(textAreas: boolean): ToolId {
    return this.recent.find((id) => id !== 'select' && id !== 'crop' && id !== 'extract' && (id !== 'text' || textAreas)) ?? 'highlight';
  }
}
