import {
  App, Modal, Notice, PluginSettingTab, Setting, type ColorComponent, type Plugin, type SettingDefinition,
  type SettingDefinitionItem,
} from 'obsidian';
import { validFolderName } from './files';
import { strings, type Strings } from './i18n';
import { altLabel, deleteKeys, menuKeys, redoCode, saveCode, shortcutLabel, toolKeys, tools, undoCode } from './keys';
import { defaultStepStyle, isColour, isStepSize, stepSizes, type StepSize, type StepStyle } from './stepStyle';

export type Pixelation = 'secure' | 'reversible';

export interface Settings {
  /** Name of the folder beside each edited image that keeps its Original and marks. */
  originalsFolder: string;
  editButton: boolean;
  openOnPaste: boolean;
  renamePasted: boolean;
  markColour: string;
  /** The Default step style: what a new Step marker gets (ADR 0004). */
  stepSize: StepSize;
  stepColour: string;
  stepInkColour: string;
  /** Whether pixelation is burned into the Original as well. */
  pixelation: Pixelation;
}

export const defaultSettings: Settings = {
  // Visible by default: Obsidian Sync skips folders that start with a dot.
  originalsFolder: '_originals',
  editButton: true,
  openOnPaste: false,
  renamePasted: false,
  markColour: '#e03131',
  stepSize: defaultStepStyle.size,
  stepColour: defaultStepStyle.fill,
  stepInkColour: defaultStepStyle.ink,
  // Only for new installs: an install that already has Originals keeps Reversible pixelation (ADR 0003).
  pixelation: 'secure',
};

const isPixelation = (value: unknown): value is Pixelation => value === 'secure' || value === 'reversible';

// The stored pixelation mode, or null when none was chosen yet and the plugin has to decide.
export function storedPixelation(data: unknown): Pixelation | null {
  const value = (data && typeof data === 'object' ? data : {}) as { pixelation?: unknown };
  return isPixelation(value.pixelation) ? value.pixelation : null;
}

export function defaultStepStyleOf(settings: Settings): StepStyle {
  return { size: settings.stepSize, fill: settings.stepColour, ink: settings.stepInkColour };
}

export function readSettings(data: unknown): Settings {
  const stored = (data && typeof data === 'object' ? data : {}) as Partial<Record<keyof Settings, unknown>>;
  const text = (key: 'markColour' | 'stepColour' | 'stepInkColour') => {
    const value = stored[key];
    return isColour(value) ? value : defaultSettings[key];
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
    stepSize: isStepSize(stored.stepSize) ? stored.stepSize : defaultSettings.stepSize,
    stepColour: text('stepColour'),
    stepInkColour: text('stepInkColour'),
    pixelation: storedPixelation(data) ?? defaultSettings.pixelation,
  };
}

export interface SettingsHost extends Plugin {
  settings: Settings;
  saveSettings(): Promise<void>;
  findOriginalsFolders(name: string): Promise<string[]>;
  changeOriginalsFolder(name: string, move: boolean): Promise<void>;
  /** Originals whose pixelation is not burned in yet. */
  findClearOriginals(): Promise<string[]>;
  burnInOriginals(marksPaths: string[]): Promise<void>;
}

// Offers to burn the pixelation of existing Originals in when Secure pixelation is turned on.
class BurnInModal extends Modal {
  private answer = false;

  constructor(app: App, private readonly t: Strings, private readonly count: number, private readonly done: (burn: boolean) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    this.titleEl.setText(t.burnTitle);
    this.contentEl.createEl('p', { text: t.burnBody(this.count) });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t.burnSkip).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(t.burnConfirm).setDestructive().onClick(() => {
        this.answer = true;
        this.close();
      }));
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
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

type ToggleKey = 'editButton' | 'openOnPaste' | 'renamePasted';
type ColourKey = 'markColour' | 'stepColour' | 'stepInkColour';

const isToggleKey = (key: string): key is ToggleKey => key === 'editButton' || key === 'openOnPaste' || key === 'renamePasted';

// Declared rather than drawn (Obsidian 1.13+), so every row shows up in Obsidian's settings search.
export class SettingsTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: SettingsHost) {
    super(app, plugin);
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const t = strings();
    return [
      {
        type: 'group',
        heading: t.settingsOriginals,
        items: [
          this.folderSetting(t),
          {
            name: t.settingPixelation,
            desc: t.settingPixelationDesc,
            control: { type: 'dropdown', key: 'pixelation', options: { secure: t.pixelationSecure, reversible: t.pixelationReversible } },
          },
        ],
      },
      {
        type: 'group',
        heading: t.settingsNotes,
        items: [{ name: t.settingEditButton, desc: t.settingEditButtonDesc, control: { type: 'toggle', key: 'editButton' } }],
      },
      {
        type: 'group',
        heading: t.settingsPaste,
        items: [
          { name: t.settingOpenOnPaste, desc: t.settingOpenOnPasteDesc, control: { type: 'toggle', key: 'openOnPaste' } },
          { name: t.settingRename, desc: t.settingRenameDesc, control: { type: 'toggle', key: 'renamePasted' } },
        ],
      },
      {
        type: 'group',
        heading: t.settingsSteps,
        items: [
          {
            name: t.settingStepSize,
            desc: t.settingStepDesc,
            control: { type: 'dropdown', key: 'stepSize', options: Object.fromEntries(stepSizes.map((size) => [size, t.stepSizeName[size]])) },
          },
          this.colourSetting(t, t.settingStepColour, t.settingStepDesc, 'stepColour'),
          this.colourSetting(t, t.settingStepInkColour, t.settingStepDesc, 'stepInkColour'),
        ],
      },
      {
        type: 'group',
        heading: t.settingsColours,
        items: [this.colourSetting(t, t.settingMarkColour, t.settingColourDesc, 'markColour')],
      },
      { type: 'group', heading: t.settingsShortcuts, items: this.shortcutSettings(t) },
    ];
  }

  override getControlValue(key: string): unknown {
    if (key === 'pixelation') return this.plugin.settings.pixelation;
    if (key === 'stepSize') return this.plugin.settings.stepSize;
    return isToggleKey(key) ? this.plugin.settings[key] : undefined;
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'pixelation') {
      if (value === 'secure' || value === 'reversible') await this.setPixelation(value);
      return;
    }
    if (key === 'stepSize') {
      if (!isStepSize(value)) return;
      this.plugin.settings.stepSize = value;
      await this.plugin.saveSettings();
      return;
    }
    if (!isToggleKey(key) || typeof value !== 'boolean') return;
    this.plugin.settings[key] = value;
    await this.plugin.saveSettings();
  }

  // A text field and an Apply button: renaming the folder may move Originals, so it waits for a click.
  private folderSetting(t: Strings): SettingDefinition {
    const desc = () => {
      const fragment = createFragment();
      fragment.appendText(t.settingFolderDesc);
      fragment.createDiv({ cls: 'editable-screenshots-warning', text: t.settingFolderWarning });
      return fragment;
    };
    return {
      name: t.settingFolder,
      desc: desc(),
      render: (setting) => {
        let folderInput = this.plugin.settings.originalsFolder;
        setting.setName(t.settingFolder).setDesc(desc())
          .addText((text) => text.setPlaceholder(defaultSettings.originalsFolder).setValue(folderInput)
            .onChange((value) => { folderInput = value; }))
          .addButton((button) => button.setButtonText(t.settingFolderApply).onClick(() => void this.applyFolder(t, folderInput)));
      },
    };
  }

  private colourSetting(t: Strings, name: string, desc: string, key: ColourKey): SettingDefinition {
    const { plugin } = this;
    return {
      name,
      desc,
      render: (setting) => {
        let picker: ColorComponent | undefined;
        setting.setName(name).setDesc(desc)
          .addColorPicker((component) => {
            picker = component.setValue(plugin.settings[key]).onChange(async (value) => {
              plugin.settings[key] = value;
              await plugin.saveSettings();
            });
          })
          .addExtraButton((button) => button.setIcon('rotate-ccw').setTooltip(t.reset).onClick(async () => {
            plugin.settings[key] = defaultSettings[key];
            await plugin.saveSettings();
            picker?.setValue(defaultSettings[key]);
          }));
      },
    };
  }

  // One row per shortcut, so searching for "undo" or "arrow" finds its key.
  private shortcutSettings(t: Strings): SettingDefinition[] {
    const row = (name: string, keys: string[]): SettingDefinition => ({
      name,
      render: (setting) => {
        setting.setName(name);
        setting.controlEl.addClass('editable-screenshots-keys');
        for (const key of keys) setting.controlEl.createEl('kbd', { text: key });
      },
    });
    const rows: SettingDefinition[] = [];
    for (const tool of tools) {
      const keys = toolKeys(t, tool);
      if (tool.id !== 'select' && keys) rows.push(row(tool.label(t), [keys]));
    }
    rows.push(
      row(t.shortcutSelect, [t.keyEscape]),
      row(t.shortcutUndo, [shortcutLabel(t, undoCode)]),
      row(t.shortcutRedo, [shortcutLabel(t, undoCode, true), shortcutLabel(t, redoCode)]),
      row(t.shortcutCycle, [t.keyTab, `${t.keyShift}+${t.keyTab}`]),
      row(t.shortcutMove, [t.keyArrows]),
      row(t.shortcutResize, [`${altLabel(t)}+${t.keyArrows}`]),
      row(t.shortcutPlace, [t.keySpace]),
      row(t.shortcutMenu, menuKeys(t)),
      row(t.shortcutDelete, deleteKeys.map((key) => (key === 'Delete' ? t.keyDelete : t.keyBackspace))),
      row(t.shortcutSave, [shortcutLabel(t, saveCode), t.keyEnter]),
    );
    return rows;
  }

  private async setPixelation(value: Pixelation): Promise<void> {
    const { plugin } = this;
    const before = plugin.settings.pixelation;
    plugin.settings.pixelation = value;
    await plugin.saveSettings();
    if (value !== 'secure' || before === 'secure') return;
    const clear = await plugin.findClearOriginals();
    if (!clear.length) return;
    const burn = await new Promise<boolean>((resolve) => new BurnInModal(this.app, strings(), clear.length, resolve).open());
    if (burn) await plugin.burnInOriginals(clear);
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
  }
}
