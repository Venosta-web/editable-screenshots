import { App, Modal, Notice, PluginSettingTab, Setting, type Plugin } from 'obsidian';
import { validFolderName } from './files';
import { strings, type Strings } from './i18n';
import { deleteKeys, saveCode, shortcutLabel, toolKeys, tools, undoCode } from './keys';

export interface Settings {
  /** Name of the folder beside each edited image that keeps its Original and marks. */
  originalsFolder: string;
  editButton: boolean;
  openOnPaste: boolean;
  renamePasted: boolean;
  markColour: string;
  stepColour: string;
  stepInkColour: string;
}

export const defaultSettings: Settings = {
  // Visible by default: Obsidian Sync skips folders that start with a dot.
  originalsFolder: '_originals',
  editButton: true,
  openOnPaste: false,
  renamePasted: false,
  markColour: '#e03131',
  stepColour: '#e03131',
  stepInkColour: '#ffffff',
};

const colour = /^#[0-9a-f]{6}$/i;

export function readSettings(data: unknown): Settings {
  const stored = (data && typeof data === 'object' ? data : {}) as Partial<Record<keyof Settings, unknown>>;
  const text = (key: 'markColour' | 'stepColour' | 'stepInkColour') => {
    const value = stored[key];
    return typeof value === 'string' && colour.test(value) ? value : defaultSettings[key];
  };
  const flag = (key: 'editButton' | 'openOnPaste' | 'renamePasted') => {
    const value = stored[key];
    return typeof value === 'boolean' ? value : defaultSettings[key];
  };
  const folder = stored.originalsFolder;
  return {
    originalsFolder: typeof folder === 'string' && validFolderName(folder) ? folder : defaultSettings.originalsFolder,
    editButton: flag('editButton'),
    openOnPaste: flag('openOnPaste'),
    renamePasted: flag('renamePasted'),
    markColour: text('markColour'),
    stepColour: text('stepColour'),
    stepInkColour: text('stepInkColour'),
  };
}

export interface SettingsHost extends Plugin {
  settings: Settings;
  saveSettings(): Promise<void>;
  findOriginalsFolders(name: string): Promise<string[]>;
  changeOriginalsFolder(name: string, move: boolean): Promise<void>;
}

// Asks whether Originals already saved under the old folder name move along. Resolves with the answer,
// or null when the dialog is closed without one.
class MoveOriginalsModal extends Modal {
  private answer: boolean | null = null;

  constructor(app: App, private readonly t: Strings, private readonly count: number, private readonly from: string,
    private readonly to: string, private readonly done: (move: boolean | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    this.titleEl.setText(t.moveTitle);
    this.contentEl.createEl('p', { text: t.moveBody(this.count, this.from, this.to) });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t.moveSkip).onClick(() => this.finish(false)))
      .addButton((button) => button.setButtonText(t.moveConfirm).setCta().onClick(() => this.finish(true)));
  }

  private finish(move: boolean): void {
    this.answer = move;
    this.close();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}

export class SettingsTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: SettingsHost) {
    super(app, plugin);
  }

  override display(): void {
    const t = strings();
    const { containerEl, plugin } = this;
    containerEl.empty();

    new Setting(containerEl).setName(t.settingsOriginals).setHeading();
    let folderInput = plugin.settings.originalsFolder;
    const folder = new Setting(containerEl).setName(t.settingFolder).setDesc(t.settingFolderDesc);
    folder.descEl.createDiv({ cls: 'editable-screenshots-warning', text: t.settingFolderWarning });
    folder
      .addText((text) => text.setPlaceholder(defaultSettings.originalsFolder).setValue(folderInput)
        .onChange((value) => { folderInput = value; }))
      .addButton((button) => button.setButtonText(t.settingFolderApply).onClick(() => void this.applyFolder(t, folderInput)));

    new Setting(containerEl).setName(t.settingsNotes).setHeading();
    new Setting(containerEl).setName(t.settingEditButton).setDesc(t.settingEditButtonDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.editButton).onChange(async (value) => {
        plugin.settings.editButton = value;
        await plugin.saveSettings();
      }));

    new Setting(containerEl).setName(t.settingsPaste).setHeading();
    new Setting(containerEl).setName(t.settingOpenOnPaste).setDesc(t.settingOpenOnPasteDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.openOnPaste).onChange(async (value) => {
        plugin.settings.openOnPaste = value;
        await plugin.saveSettings();
      }));
    new Setting(containerEl).setName(t.settingRename).setDesc(t.settingRenameDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.renamePasted).onChange(async (value) => {
        plugin.settings.renamePasted = value;
        await plugin.saveSettings();
      }));

    new Setting(containerEl).setName(t.settingsColours).setHeading();
    const colourSetting = (name: string, key: 'markColour' | 'stepColour' | 'stepInkColour') => {
      new Setting(containerEl).setName(name).setDesc(t.settingColourDesc)
        .addColorPicker((picker) => picker.setValue(plugin.settings[key]).onChange(async (value) => {
          plugin.settings[key] = value;
          await plugin.saveSettings();
        }))
        .addExtraButton((button) => button.setIcon('rotate-ccw').setTooltip(t.reset).onClick(async () => {
          plugin.settings[key] = defaultSettings[key];
          await plugin.saveSettings();
          this.display();
        }));
    };
    colourSetting(t.settingMarkColour, 'markColour');
    colourSetting(t.settingStepColour, 'stepColour');
    colourSetting(t.settingStepInkColour, 'stepInkColour');

    new Setting(containerEl).setName(t.settingsShortcuts).setHeading();
    const list = containerEl.createEl('dl', { cls: 'editable-screenshots-shortcuts' });
    const row = (label: string, keys: string[]) => {
      const item = list.createDiv();
      item.createEl('dt', { text: label });
      const bindings = item.createEl('dd');
      for (const key of keys) bindings.createEl('kbd', { text: key });
    };
    for (const tool of tools) {
      const keys = toolKeys(t, tool);
      if (tool.id !== 'select' && keys) row(tool.label(t), [keys]);
    }
    row(t.shortcutSelect, [t.keyEscape]);
    row(t.shortcutUndo, [shortcutLabel(t, undoCode)]);
    row(t.shortcutDelete, deleteKeys.map((key) => (key === 'Delete' ? t.keyDelete : t.keyBackspace)));
    row(t.shortcutSave, [shortcutLabel(t, saveCode), t.keyEnter]);
  }

  private async applyFolder(t: Strings, name: string): Promise<void> {
    const { plugin } = this;
    const current = plugin.settings.originalsFolder;
    if (!validFolderName(name)) {
      new Notice(t.settingFolderInvalid);
      return;
    }
    if (name === current) {
      new Notice(t.settingFolderSame);
      return;
    }
    const folders = await plugin.findOriginalsFolders(current);
    const move = folders.length
      ? await new Promise<boolean | null>((resolve) => new MoveOriginalsModal(this.app, t, folders.length, current, name, resolve).open())
      : false;
    if (move === null) return;
    await plugin.changeOriginalsFolder(name, move);
    this.display();
  }
}
