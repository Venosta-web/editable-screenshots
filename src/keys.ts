// Editor-local shortcuts use Ctrl on Windows and Linux, Cmd on macOS.
import { Platform } from 'obsidian';
import type { Strings } from './i18n';

export type ToolId = 'select' | 'highlight' | 'step' | 'arrow' | 'pixelate' | 'redact' | 'label' | 'magnifier' | 'spotlight' | 'extract' | 'text' | 'crop';

export interface Tool {
  id: ToolId;
  icon: string;
  code?: string;
  shift?: boolean;
  label: (t: Strings) => string;
  // A shorter text for the toolbar button, where the label would be too long; tooltips and hints keep the label.
  buttonText?: (t: Strings) => string;
  hint: (t: Strings) => string;
}

export const tools: Tool[] = [
  { id: 'select', icon: 'mouse-pointer-2', label: (t) => t.toolSelect, hint: (t) => t.toolSelectHint },
  { id: 'highlight', icon: 'square', code: 'KeyR', label: (t) => t.toolHighlight, hint: (t) => t.toolHighlightHint },
  { id: 'step', icon: 'circle-dot', code: 'KeyI', label: (t) => t.toolStep, hint: (t) => t.toolStepHint(1) },
  { id: 'arrow', icon: 'move-up-right', code: 'KeyL', label: (t) => t.toolArrow, hint: (t) => t.toolArrowHint },
  { id: 'pixelate', icon: 'eye-off', code: 'KeyB', label: (t) => t.toolPixelate, hint: (t) => t.toolPixelateHint },
  { id: 'redact', icon: 'rectangle-horizontal', code: 'KeyB', shift: true, label: (t) => t.toolRedact, hint: (t) => t.toolRedactHint },
  { id: 'label', icon: 'type', label: (t) => t.toolLabel, hint: (t) => t.toolLabelHint },
  { id: 'magnifier', icon: 'zoom-in', label: (t) => t.toolMagnifier, hint: (t) => t.toolMagnifierHint },
  { id: 'spotlight', icon: 'sun', label: (t) => t.toolSpotlight, hint: (t) => t.toolSpotlightHint },
  { id: 'extract', icon: 'text-select', code: 'KeyT', shift: true, label: (t) => t.extractText, hint: (t) => t.extractHint },
  // Only while Image text recognition is on (ADR 0012).
  { id: 'text', icon: 'scan-text', code: 'KeyT', label: (t) => t.toolText, buttonText: (t) => t.toolTextButton, hint: (t) => t.toolTextHint },
  { id: 'crop', icon: 'crop', code: 'KeyX', shift: true, label: (t) => t.toolCrop, hint: (t) => t.toolCropHint },
];

export const undoCode = 'KeyZ';
// Redo is Ctrl/Cmd+Shift+Z, or Ctrl/Cmd+Y.
export const redoCode = 'KeyY';
export const saveCode = 'KeyS';
export const selectAllCode = 'KeyA';
export const duplicateCode = 'KeyD';
export const deleteKeys = ['Delete', 'Backspace'];

// Physical key codes keep the existing Ctrl/Cmd bindings independent of the interface language.
// Leave editor actions and standard clipboard operations available.
const reserved = new Set([
  saveCode, undoCode, 'Shift+' + undoCode, redoCode, selectAllCode, duplicateCode, 'KeyC', 'KeyV', 'KeyX', 'Shift+KeyV',
]);
export const shortcutChoices = new Map<string, { code: string; shift: boolean }>();
for (const shift of [false, true]) {
  for (const key of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {
    const code = /[0-9]/.test(key) ? 'Digit' + key : 'Key' + key;
    const id = shortcutId({ code, shift });
    if (!reserved.has(id)) shortcutChoices.set(id, { code, shift });
  }
}

export function shortcutId({ code, shift }: Pick<Tool, 'code' | 'shift'>): string {
  return code ? (shift ? 'Shift+' : '') + code : '';
}

export type ToolShortcuts = Partial<Record<ToolId, string>>;

/** Missing entries inherit the default. An empty string explicitly frees the shortcut. */
export function toolsWithShortcuts(overrides: ToolShortcuts): Tool[] | null {
  const used = new Set<string>();
  const configured: Tool[] = [];
  for (const tool of tools) {
    const value = tool.id === 'select' ? undefined : overrides[tool.id];
    const key = value ?? shortcutId(tool);
    if (key && used.has(key)) return null;
    used.add(key);
    // Older versions offered Ctrl/Cmd+D for tools. Honour an existing assignment until the user frees it.
    const shortcut = key === duplicateCode ? { code: duplicateCode, shift: false } : shortcutChoices.get(key);
    if (value !== undefined && key && !shortcut) return null;
    configured.push(value === undefined ? tool : { ...tool, code: shortcut?.code, shift: shortcut?.shift });
  }
  return configured;
}

/** Text entry and native input controls own their keys and paste, including during guide review. */
export function isInputTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(element?.isContentEditable
    || element?.matches?.('input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"]'));
}

// Opens the style menu of the selected mark or focused tool from the keyboard.
export function isMenuKey(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return (event.key === 'ContextMenu' && !event.shiftKey) || (event.key === 'F10' && event.shiftKey);
}

export function menuKeys(t: Strings): string[] {
  return [`${t.keyShift}+F10`, t.keyMenu];
}

export function isMod(event: KeyboardEvent): boolean {
  return Platform.isMacOS ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

export function hasOtherModifier(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
}

export const arrowSteps: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

export function altLabel(t: Strings): string {
  return Platform.isMacOS ? '⌥' : t.keyAlt;
}

export function modLabel(t: Strings): string {
  return Platform.isMacOS ? '⌘' : t.keyCtrl;
}

function keyName(code: string): string {
  return code.replace(/^(?:Key|Digit)([A-Z0-9])$/, '$1');
}

export function shortcutLabel(t: Strings, code: string, shift = false): string {
  return [modLabel(t), ...(shift ? [t.keyShift] : []), keyName(code)].join('+');
}

// The same shortcut in the form `aria-keyshortcuts` expects, for screen readers.
export function ariaShortcut(code: string, shift = false): string {
  return [Platform.isMacOS ? 'Meta' : 'Control', ...(shift ? ['Shift'] : []), keyName(code)].join('+');
}

export function toolAriaKeys(tool: Tool): string | null {
  if (tool.id === 'select') return 'Escape';
  return tool.code ? ariaShortcut(tool.code, tool.shift) : null;
}

export function toolKeys(t: Strings, tool: Tool): string | null {
  if (tool.id === 'select') return t.keyEscape;
  return tool.code ? shortcutLabel(t, tool.code, tool.shift) : null;
}
