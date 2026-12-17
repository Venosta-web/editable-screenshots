import { describe, expect, it, vi } from 'vitest';
import { EditorPreferences } from '../src/editorPreferences';
import { defaultLineStyleOf, readSettings } from '../src/settings';

vi.mock('obsidian', () => ({
  Platform: { isMacOS: false },
  PluginSettingTab: class {},
  FuzzySuggestModal: class {},
  Modal: class {},
}));

function profile() {
  const values = new Map<string, unknown>();
  return {
    loadLocalStorage: (key: string) => values.get(key),
    saveLocalStorage: vi.fn((key: string, value: unknown) => { values.set(key, structuredClone(value)); }),
  };
}

describe('Editor preferences on this device', () => {
  it('keeps the pin order, labels, recent tools and panel separate for two profiles sharing a vault', () => {
    const vault = { arrowSize: 'large', arrowColour: '#123456', pixelation: 'reversible',
      indexedFolders: ['Guides'], imageText: true, textAreasOnly: true };
    const desktop = profile();
    const laptop = profile();
    const first = new EditorPreferences(desktop);
    const original = first.pinned;
    first.togglePin('select');
    first.togglePin('pixelate');
    first.togglePin('select');
    first.setLabels(false);
    first.setPanel(true);
    first.remember('arrow');

    const second = new EditorPreferences(laptop);
    expect(second.pinned).toEqual(original);
    expect(second.panelOpen).toBe(false);
    expect(second.labels).toBe(true);
    expect(second.recent).toEqual([]);
    second.togglePin('crop');
    second.remember('highlight');

    const reopened = new EditorPreferences(desktop);
    expect(reopened.pinned).toEqual(['step', 'arrow', 'highlight', 'redact', 'crop', 'pixelate', 'select']);
    expect(reopened.labels).toBe(false);
    expect(reopened.panelOpen).toBe(true);
    expect(reopened.recent).toEqual(['arrow']);
    expect(new EditorPreferences(laptop).pinned).not.toContain('crop');
    for (const device of [desktop, laptop]) {
      const local = device.saveLocalStorage.mock.calls.at(-1)![1] as object;
      expect(Object.keys(local).sort()).toEqual(['labels', 'panelOpen', 'pinned', 'recent']);
      const settings = readSettings({ ...vault, ...local });
      expect(settings).toEqual(readSettings(vault));
      expect(settings).toMatchObject(vault);
      expect(defaultLineStyleOf(settings, 'arrow')).toEqual({ size: 'large', colour: '#123456' });
    }

    reopened.resetToolbar();
    const reset = new EditorPreferences(desktop);
    expect(reset.pinned).toEqual(original);
    expect(reset.labels).toBe(true);
    expect(reset.panelOpen).toBe(true);
    expect(reset.recent).toEqual(['arrow']);
  });

  it('remembers three distinct choices and skips unavailable tools without forgetting them', () => {
    const device = profile();
    const prefs = new EditorPreferences(device);
    expect(prefs.drawingTool(true)).toBe('highlight');
    prefs.setPanel(false);
    expect(device.saveLocalStorage).not.toHaveBeenCalled();
    prefs.togglePin('text');
    prefs.remember('select');
    prefs.remember('arrow');
    prefs.remember('crop');
    prefs.remember('arrow');
    prefs.remember('text');
    expect(prefs.recent).toEqual(['text', 'arrow', 'crop']);
    device.saveLocalStorage.mockClear();
    const reopened = new EditorPreferences(device);
    reopened.remember('text');
    expect(reopened.drawingTool(false)).toBe('arrow');
    expect(reopened.drawingTool(true)).toBe('text');
    expect(reopened.pinned).toContain('text');
    expect(device.saveLocalStorage).not.toHaveBeenCalled();
  });

  it('still lets the user choose tools when device storage is unavailable', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fail = () => { throw new Error('Storage unavailable'); };
      for (const loadLocalStorage of [fail, () => null]) {
        const prefs = new EditorPreferences({ loadLocalStorage, saveLocalStorage: fail });
        prefs.remember('arrow');
        prefs.togglePin('pixelate');
        expect(prefs.drawingTool(false)).toBe('arrow');
        expect(prefs.pinned).toContain('pixelate');
      }
      expect(warning).toHaveBeenCalledTimes(2);
    } finally {
      warning.mockRestore();
    }
  });

  it('allows an empty tray and ignores obsolete or malformed stored values', () => {
    const device = profile();
    const prefs = new EditorPreferences(device);
    for (const id of prefs.pinned) prefs.togglePin(id);
    expect(new EditorPreferences(device).pinned).toEqual([]);
    const saved = { pinned: ['old', 'step', 'step', 1], recent: ['crop', 'select', 'old'], labels: 0, panelOpen: 'true' };
    const restored = new EditorPreferences({ ...device, loadLocalStorage: () => saved });
    expect(restored.pinned).toEqual(['step']);
    expect(restored.recent).toEqual(['crop', 'select']);
    expect(restored.drawingTool(true)).toBe('highlight');
    expect(restored.labels).toBe(true);
    expect(restored.panelOpen).toBe(false);
  });
});
