import { describe, expect, it, vi } from 'vitest';
import { EditorPreferences } from '../src/editorPreferences';
import { layoutOf } from '../src/annotationPresets';
import { emptyAnnotations, type Annotations } from '../src/marks';
import { stringsFor } from '../src/i18n';
import { shortcutId, toolAriaKeys, toolKeys, tools } from '../src/keys';
import { defaultLineStyleOf, readSettings, SettingsTab, type SettingsHost } from '../src/settings';

vi.mock('obsidian', () => ({
  Platform: { isMacOS: false },
  getLanguage: () => 'en',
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
  it('shares documentation layouts across profiles without sharing their toolbar or preview text', () => {
    const desktop = profile();
    const laptop = profile();
    const template = { name: 'Team setup', markdown: '## {{title}}\n\n{{screenshot}}\n\n{{verification}}' };
    const settings = readSettings({ documentationTemplates: [{ ...template, title: 'My draft' }] });
    new EditorPreferences(desktop).togglePin('arrow');
    const synced = readSettings(JSON.parse(JSON.stringify(settings)));
    expect(synced.documentationTemplates).toEqual([template]);
    expect(new EditorPreferences(laptop).pinned).not.toEqual(new EditorPreferences(desktop).pinned);
    expect(JSON.stringify(desktop.saveLocalStorage.mock.calls)).not.toContain(template.name);
    expect(readSettings({}).documentationTemplates).toEqual([]);
  });

  it('saves the default instruction format in the vault and ignores invalid values', async () => {
    const saveSettings = vi.fn();
    const plugin = { settings: readSettings({}), saveSettings, indexing: { onChange() {} } } as unknown as SettingsHost;
    const tab = new SettingsTab(plugin.app, plugin);
    expect(tab.getControlValue('instructionFormat')).toBe('numbered');
    for (const instructionFormat of ['table', 'caption', 'checklist', 'numbered']) {
      await tab.setControlValue('instructionFormat', instructionFormat);
      expect(tab.getControlValue('instructionFormat')).toBe(instructionFormat);
      expect(readSettings(JSON.parse(JSON.stringify(plugin.settings))).instructionFormat).toBe(instructionFormat);
    }
    await tab.setControlValue('instructionFormat', 'bad');
    expect(saveSettings).toHaveBeenCalledTimes(4);
    expect(tab.getControlValue('instructionFormat')).toBe('numbered');
    expect(readSettings({ instructionFormat: 'bad' }).instructionFormat).toBe('numbered');
  });

  it('shares named presets across profiles while remembering only the last crop, masks and tools locally', () => {
    const desktop = profile();
    const first = new EditorPreferences(desktop);
    const size = { width: 640, height: 480 };
    const state: Annotations = {
      ...emptyAnnotations(), crop: { x: 20, y: 10, w: 600, h: 450 },
      marks: [{ type: 'redact', x: 32, y: 45, w: 150, h: 30, fill: '#123456' }],
      textAreas: [{ type: 'text', x: 30, y: 200, w: 350, h: 100 }],
    };
    first.remember('redact');
    first.rememberLayout(state, size);
    const preset = { name: 'Console', ...layoutOf(state, size, ['redact', 'text']) };
    const settings = readSettings({ annotationPresets: [preset], imageText: true });
    const otherSize = { width: 120, height: 60 };
    const other = { ...emptyAnnotations(), crop: { x: 5, y: 5, w: 100, h: 50 } };
    first.rememberLayout(other, otherSize);
    first.rememberLayout(emptyAnnotations(), size);
    const reopened = new EditorPreferences(desktop);
    expect(reopened.lastCrop).toEqual(layoutOf(other, otherSize, ['crop']));
    expect(reopened.lastRedactions).toEqual(layoutOf(state, size, ['redact']));
    expect(reopened.recent).toEqual(['redact']);
    const laptop = new EditorPreferences(profile());
    const synced = readSettings(JSON.parse(JSON.stringify(settings)));
    expect(synced.annotationPresets).toEqual([preset]);
    expect(synced.imageText).toBe(true);
    expect(synced).not.toHaveProperty('lastRedactions');
    expect(laptop.lastCrop).toBeUndefined();
    expect(laptop.lastRedactions).toBeUndefined();
    expect(laptop.recent).toEqual([]);
  });

  it('keeps remapped tool keys on one profile across reopening and toolbar resets', () => {
    const desktop = profile();
    const laptop = profile();
    const prefs = new EditorPreferences(desktop);
    expect(prefs.tools.map(toolAriaKeys)).toEqual([
      'Escape', 'Control+R', 'Control+I', 'Control+L', 'Control+B', 'Control+Shift+B', null, null, null,
      'Control+Shift+T', 'Control+T', 'Control+Shift+X',
    ]);
    expect(prefs.setShortcut('arrow', 'Shift+KeyK')).toBe(true);
    expect(prefs.setShortcut('step', 'KeyL')).toBe(true);
    prefs.resetToolbar();
    const reopened = new EditorPreferences(desktop);
    const arrow = reopened.tools.find((tool) => tool.id === 'arrow')!;
    expect(toolKeys(stringsFor('de'), arrow)).toBe('Strg+Umschalt+K');
    expect(toolAriaKeys(arrow)).toBe('Control+Shift+K');
    expect(reopened.tools.find((tool) => tool.id === 'step')?.code).toBe('KeyL');
    expect(new EditorPreferences(laptop).tools).toEqual(tools);
    reopened.togglePin('pixelate');
    reopened.resetShortcuts();
    expect(new EditorPreferences(desktop).pinned).toContain('pixelate');
    expect(new EditorPreferences(desktop).tools).toEqual(tools);
  });

  it('reserves fixed keys and detects conflicts even with hidden tools, while allowing explicit swaps', () => {
    const device = profile();
    const prefs = new EditorPreferences(device);
    for (const key of ['KeyS', 'KeyZ', 'KeyY', 'Shift+KeyZ', 'KeyA', 'KeyD', 'KeyC', 'KeyV', 'KeyX', 'KeyT', 'Enter', 'KeyB', 'Shift+KeyB']) {
      expect(prefs.setShortcut('arrow', key)).toBe(false);
    }
    expect(prefs.setShortcut('select', 'KeyG')).toBe(false);
    expect(device.saveLocalStorage).not.toHaveBeenCalled();
    expect(prefs.setShortcut('step', '')).toBe(true);
    expect(new EditorPreferences(device).tools.find((tool) => tool.id === 'step')?.code).toBeUndefined();
    expect(prefs.setShortcut('highlight', 'KeyI')).toBe(true);
    expect(prefs.setShortcut('step', 'KeyR')).toBe(true);
    expect(prefs.setShortcut('step', 'KeyI')).toBe(false);
    expect(prefs.setShortcut('arrow', 'Shift+Digit2')).toBe(true);
    const restored = new EditorPreferences(device).tools;
    expect(restored.slice(1, 4).map(shortcutId)).toEqual(['KeyI', 'KeyR', 'Shift+Digit2']);
    expect(toolAriaKeys(restored[3]!)).toBe('Control+Shift+2');
  });

  it('honours an earlier extraction shortcut assignment and never starts a new capture in Extract text', () => {
    const device = profile();
    device.saveLocalStorage('editable-screenshots-editor', { shortcuts: { arrow: 'Shift+KeyT' } });
    const prefs = new EditorPreferences(device);
    expect(shortcutId(prefs.tools.find(tool => tool.id === 'arrow')!)).toBe('Shift+KeyT');
    expect(shortcutId(prefs.tools.find(tool => tool.id === 'extract')!)).toBe('');
    prefs.remember('extract');
    expect(prefs.drawingTool(false)).toBe('highlight');
  });

  it('keeps an existing Ctrl+D tool binding until freed, then reserves it for Duplicate', () => {
    const device = profile();
    device.saveLocalStorage('editable-screenshots-editor', { shortcuts: { step: 'KeyD', arrow: 'KeyI' } });
    const prefs = new EditorPreferences(device);
    expect(prefs.tools.slice(2, 4).map(shortcutId)).toEqual(['KeyD', 'KeyI']);
    expect(prefs.duplicateShortcut).toBeNull();
    expect(prefs.setShortcut('step', '')).toBe(true);
    expect(prefs.setShortcut('step', 'KeyD')).toBe(false);
    const reopened = new EditorPreferences(device);
    expect(reopened.duplicateShortcut).toBe('KeyD');
    expect(reopened.tools.slice(2, 4).map(shortcutId)).toEqual(['', 'KeyI']);
  });

  it('loads older layouts and rejects ambiguous or reserved saved bindings without changing pins', () => {
    for (const shortcuts of [undefined, { step: 'KeyL' }, { arrow: 'KeyS' }, { arrow: 'KeyK', step: 'KeyK' }]) {
      const prefs = new EditorPreferences({ ...profile(), loadLocalStorage: () => ({ pinned: ['step'], shortcuts }) });
      expect(prefs.pinned).toEqual(['step']);
      expect(prefs.tools).toEqual(tools);
    }
  });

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
      expect(Object.keys(local).sort()).toEqual(['labels', 'panelOpen', 'pinned', 'recent', 'shortcuts']);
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
