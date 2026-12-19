import type { App, Setting, SettingGroup } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../src/i18n';
import type { IndexingState } from '../src/ocr/indexingRun';
import { defaultSettings, SettingsTab, type SettingsHost } from '../src/settings';

vi.mock('obsidian', () => ({
  FuzzySuggestModal: class {},
  Modal: class {},
  PluginSettingTab: class {},
  getLanguage: () => 'en',
  Platform: { isMacOS: false },
}));

const t = stringsFor('en');

function setup(state: IndexingState | null = null) {
  let here = false;
  const settings = { ...defaultSettings, imageText: !state, indexedFolders: ['Guides'] };
  const indexing = {
    state, onChange: vi.fn(), stop: vi.fn(), start: vi.fn(),
    setHere: (on: boolean) => { here = on; },
    startBlocker: () => here ? null : t.indexingElsewhere,
  };
  const tab = new SettingsTab({} as App, { settings, indexing } as unknown as SettingsHost);
  const items = tab.getSettingDefinitions().flatMap((item) => 'items' in item ? item.items ?? [] : []);
  const definition = items.find((item) => 'name' in item && item.name === t.settingIndexNow);
  if (!definition || !('render' in definition) || !definition.render) throw new Error('Missing Index now row');
  const setText = vi.fn();
  const button = {
    setDisabled: vi.fn(),
    setButtonText: vi.fn().mockReturnThis(),
    setCta: vi.fn().mockReturnThis(),
    onClick: vi.fn().mockReturnThis(),
  };
  const row = {
    setName: vi.fn().mockReturnThis(),
    setDesc: vi.fn().mockReturnThis(),
    descEl: { createDiv: () => ({ setText, setAttr: vi.fn() }) },
    addButton: (build: (control: typeof button) => void) => build(button),
  };
  const dispose = definition.render(row as unknown as Setting, {} as SettingGroup);
  return { tab, button, setText, indexing, definition, dispose };
}

describe('image text settings', () => {
  it('explains why indexing is disabled and refreshes the same row when enabled on this device', async () => {
    const { tab, button, setText, dispose } = setup();
    expect(setText).toHaveBeenLastCalledWith(t.indexingElsewhere);
    expect(button.setDisabled).toHaveBeenLastCalledWith(true);

    await tab.setControlValue('indexHere', true);
    expect(setText).toHaveBeenLastCalledWith('');
    expect(button.setDisabled).toHaveBeenLastCalledWith(false);

    if (typeof dispose === 'function') dispose();
    await tab.setControlValue('indexHere', false);
    expect(button.setDisabled).toHaveBeenLastCalledWith(false);
  });

  it('keeps Stop usable for a running index after recognition is turned off', () => {
    const { button, indexing, definition } = setup({ downloading: false, done: 0, total: 1 });
    expect(typeof definition.visible === 'function' && definition.visible()).toBe(true);
    expect(button.setButtonText).toHaveBeenCalledWith(t.stopIndexing);
    expect(button.setDisabled).not.toHaveBeenCalled();
    const click = button.onClick.mock.calls[0]?.[0] as (() => void);
    click();
    expect(indexing.stop).toHaveBeenCalledOnce();
  });
});
