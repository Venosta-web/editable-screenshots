import { describe, expect, it, vi } from 'vitest';
import { Platform } from 'obsidian';
import { stringsFor } from '../src/i18n';
import { editorCommand, redoKeys, shortcutLabel, tools } from '../src/keys';

vi.mock('obsidian', () => ({ Platform: { isMacOS: false } }));

function command(key: string, code: string, overrides: Partial<KeyboardEvent> = {}) {
  return editorCommand({ key, code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...overrides }, tools);
}

describe('editor letter shortcuts', () => {
  it.each([
    ['QWERTY', 'KeyZ', 'KeyY'],
    ['QWERTZ', 'KeyY', 'KeyZ'],
    ['AZERTY', 'KeyW', 'KeyY'],
  ])('uses the letters printed in the shortcut guide on %s', (_, z, y) => {
    expect(command('z', z)).toBe('undo');
    expect(command('Z', z)).toBe('undo');
    expect(command('Z', z, { shiftKey: true })).toBe('redo');
    expect(command('y', y)).toBe('redo');
    expect(command('Y', y, { shiftKey: true })).toBeNull();
    expect(command('w', 'KeyZ')).toBeNull();
  });

  it('keeps alternate Redo bindings together across the guide, tooltip and accessible name', () => {
    expect(redoKeys(stringsFor('de'))).toEqual({
      labels: ['Strg+Umschalt+Z', 'Strg+Y'], aria: 'Control+Shift+Z Control+Y',
    });
  });

  it('uses the same layout for tools and save, and preserves non-Latin fallback', () => {
    expect(command('s', 'KeyB')).toBe('save');
    expect(command('b', 'KeyS')).toBe('pixelate');
    expect(command('B', 'KeyS', { shiftKey: true })).toBe('redact');
    expect(command('я', 'KeyZ')).toBe('undo');
    expect(command('Unidentified', 'KeyZ')).toBe('undo');
    expect(command('ü', 'KeyZ')).toBeNull();
    expect(command('Dead', 'KeyZ')).toBeNull();
    expect(command(';', 'KeyY')).toBeNull();
    expect(command('z', 'KeyY', { altKey: true })).toBeNull();
    expect(command('z', 'KeyY', { ctrlKey: false })).toBeNull();
    expect(command('z', 'KeyY', { metaKey: true })).toBeNull();
  });

  it('requires Command on macOS, regardless of interface language', () => {
    const mac = vi.spyOn(Platform, 'isMacOS', 'get').mockReturnValue(true);
    try {
      expect(command('z', 'KeyY')).toBeNull();
      expect(command('z', 'KeyY', { ctrlKey: false, metaKey: true })).toBe('undo');
      expect(redoKeys(stringsFor('en')).aria).toBe('Meta+Shift+Z Meta+Y');
      expect(stringsFor('de').copyPathFailed(shortcutLabel(stringsFor('de'), 'KeyC'))).toContain('⌘+C');
    } finally {
      mac.mockRestore();
    }
  });
});
