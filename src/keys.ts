// Shortcuts inside the editor. They only apply while the editor is open, so they never clash with
// Obsidian's own hotkeys. Ctrl on Windows and Linux, Cmd on macOS.
import { Platform } from 'obsidian';
import type { Strings } from './i18n';

export type ToolId = 'select' | 'highlight' | 'step' | 'arrow' | 'pixelate' | 'redact' | 'text' | 'crop';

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
  // Only while Image text recognition is on (ADR 0012).
  { id: 'text', icon: 'scan-text', code: 'KeyT', label: (t) => t.toolText, buttonText: (t) => t.toolTextButton, hint: (t) => t.toolTextHint },
  { id: 'crop', icon: 'crop', code: 'KeyX', shift: true, label: (t) => t.toolCrop, hint: (t) => t.toolCropHint },
];

export const undoCode = 'KeyZ';
// Redo is Ctrl/Cmd+Shift+Z, or Ctrl/Cmd+Y.
export const redoCode = 'KeyY';
export const saveCode = 'KeyS';
export const deleteKeys = ['Delete', 'Backspace'];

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

export function shortcutLabel(t: Strings, code: string, shift = false): string {
  const key = code.replace(/^Key([A-Z])$/, '$1');
  return [modLabel(t), ...(shift ? [t.keyShift] : []), key].join('+');
}

// The same shortcut in the form `aria-keyshortcuts` expects, for screen readers.
export function ariaShortcut(code: string, shift = false): string {
  return [Platform.isMacOS ? 'Meta' : 'Control', ...(shift ? ['Shift'] : []), code.replace(/^Key([A-Z])$/, '$1')].join('+');
}

export function toolAriaKeys(tool: Tool): string | null {
  if (tool.id === 'select') return 'Escape';
  return tool.code ? ariaShortcut(tool.code, tool.shift) : null;
}

export function toolKeys(t: Strings, tool: Tool): string | null {
  if (tool.id === 'select') return t.keyEscape;
  return tool.code ? shortcutLabel(t, tool.code, tool.shift) : null;
}
