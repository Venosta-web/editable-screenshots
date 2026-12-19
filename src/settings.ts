import {
  App, FuzzySuggestModal, Modal, Notice, PluginSettingTab, Setting, TFolder, getLanguage, setIcon, type ColorComponent, type Plugin,
  type SettingDefinition, type SettingDefinitionItem,
} from 'obsidian';
import { validFolderName } from './files';
import { readPresets, type AnnotationPreset } from './annotationPresets';
import { readTemplates, type DocumentationTemplate } from './documentationTemplates';
import { TemplateSettingsModal } from './templateModal';
import type { EditorPreferences } from './editorPreferences';
import type { ClearOriginals, ScreenshotStore } from './store/store';
import { defaultLineStyle, type LineStyle, type LineTool } from './lineStyle';
import { strings, type Strings } from './i18n';
import { defaultInstructionFormat, isInstructionFormat, type InstructionFormat } from './instructions';
import { isSecondLanguage, languageForInterface, ocrLanguages, type SecondLanguage } from './ocr/languages';
import type { IndexingRun, IndexingState } from './ocr/indexingRun';
import { tidyFolders, wholeVault } from './ocr/scope';
import {
  altLabel, deleteKeys, duplicateCode, menuKeys, redoCode, saveCode, selectAllCode, shortcutChoices, shortcutId, shortcutLabel, toolKeys, tools, undoCode,
  type ToolId,
} from './keys';
import { defaultStepStyle, isColour, isStepSize, stepSizes, type StepSize, type StepStyle } from './stepStyle';

export type Pixelation = 'secure' | 'reversible';

export interface Settings {
  annotationPresets: AnnotationPreset[];
  documentationTemplates: DocumentationTemplate[];
  instructionFormat: InstructionFormat;
  /** Name of the folder beside each edited image that keeps its Original and marks. */
  originalsFolder: string;
  editButton: boolean;
  openOnPaste: boolean;
  renamePasted: boolean;
  /** Shared colour used by highlights and arrows saved before they kept their own style. */
  markColour: string;
  highlightSize: StepSize;
  highlightColour: string;
  arrowSize: StepSize;
  arrowColour: string;
  /** The Default step style: what a new Step marker gets (ADR 0004). */
  stepSize: StepSize;
  stepColour: string;
  stepInkColour: string;
  /** Whether pixelation is burned into the Original as well. */
  pixelation: Pixelation;
  /** Image text recognition (ADR 0005): off until the user turns it on. */
  imageText: boolean;
  showImageTextInReadingView: boolean;
  /** Notes in these folders get Image text sections; `/` is the whole vault. */
  indexedFolders: string[];
  /** Text-area-only recognition (ADR 0018): synced, so every Indexing device follows the same rule. */
  textAreasOnly: boolean;
  /** The language read besides English. */
  imageTextLanguage: SecondLanguage;
}

export const defaultSettings: Settings = {
  annotationPresets: [],
  documentationTemplates: [],
  instructionFormat: defaultInstructionFormat,
  // Visible by default: Obsidian Sync skips folders that start with a dot.
  originalsFolder: '_originals',
  editButton: true,
  openOnPaste: false,
  renamePasted: false,
  markColour: defaultLineStyle.colour,
  highlightSize: defaultLineStyle.size,
  highlightColour: defaultLineStyle.colour,
  arrowSize: defaultLineStyle.size,
  arrowColour: defaultLineStyle.colour,
  stepSize: defaultStepStyle.size,
  stepColour: defaultStepStyle.fill,
  stepInkColour: defaultStepStyle.ink,
  // Only for new installs: an install that already has Originals keeps Reversible pixelation (ADR 0003).
  pixelation: 'secure',
  imageText: false,
  showImageTextInReadingView: false,
  indexedFolders: [],
  textAreasOnly: false,
  imageTextLanguage: 'auto',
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

export function defaultLineStyleOf(settings: Settings, tool: LineTool): LineStyle {
  return { size: settings[`${tool}Size`], colour: settings[`${tool}Colour`] };
}

export function readSettings(data: unknown): Settings {
  const stored = (data && typeof data === 'object' ? data : {}) as Partial<Record<keyof Settings, unknown>>;
  const text = (key: 'markColour' | 'stepColour' | 'stepInkColour') => {
    const value = stored[key];
    return isColour(value) ? value : defaultSettings[key];
  };
  const flag = (key: ToggleKey) => {
    const value = stored[key];
    return typeof value === 'boolean' ? value : defaultSettings[key];
  };
  const folder = stored.originalsFolder;
  const markColour = text('markColour');
  return {
    annotationPresets: readPresets(stored.annotationPresets),
    documentationTemplates: readTemplates(stored.documentationTemplates),
    instructionFormat: isInstructionFormat(stored.instructionFormat) ? stored.instructionFormat : defaultInstructionFormat,
    originalsFolder: typeof folder === 'string' && validFolderName(folder) ? folder : defaultSettings.originalsFolder,
    editButton: flag('editButton'),
    openOnPaste: flag('openOnPaste'),
    renamePasted: flag('renamePasted'),
    markColour,
    highlightSize: isStepSize(stored.highlightSize) ? stored.highlightSize : defaultSettings.highlightSize,
    highlightColour: isColour(stored.highlightColour) ? stored.highlightColour : markColour,
    arrowSize: isStepSize(stored.arrowSize) ? stored.arrowSize : defaultSettings.arrowSize,
    arrowColour: isColour(stored.arrowColour) ? stored.arrowColour : markColour,
    stepSize: isStepSize(stored.stepSize) ? stored.stepSize : defaultSettings.stepSize,
    stepColour: text('stepColour'),
    stepInkColour: text('stepInkColour'),
    pixelation: storedPixelation(data) ?? defaultSettings.pixelation,
    imageText: flag('imageText'),
    showImageTextInReadingView: flag('showImageTextInReadingView'),
    indexedFolders: Array.isArray(stored.indexedFolders)
      ? tidyFolders(stored.indexedFolders.filter((folder): folder is string => typeof folder === 'string'))
      : [],
    textAreasOnly: flag('textAreasOnly'),
    imageTextLanguage: isSecondLanguage(stored.imageTextLanguage) ? stored.imageTextLanguage : defaultSettings.imageTextLanguage,
  };
}

/** A running indexing: fetching Language data first, then reading note `done + 1` of `total`. */
export interface SettingsHost extends Plugin {
  settings: Settings;
  readonly preferences: EditorPreferences;
  saveSettings(): Promise<void>;
  /** Where Originals, marks and Frames are kept. */
  readonly store: ScreenshotStore;
  /** Index embedded images, Stop, Remove image text, Language data and whether this device indexes. */
  readonly indexing: IndexingRun;
}

// Picks a folder of the vault, or the whole vault, to index.
class FolderModal extends FuzzySuggestModal<TFolder> {
  constructor(app: App, private readonly t: Strings, private readonly chosen: (folder: string) => void) {
    super(app);
    this.setPlaceholder(t.chooseFolder);
  }

  override getItems(): TFolder[] {
    return this.app.vault.getAllFolders(true);
  }

  override getItemText(folder: TFolder): string {
    return folder.isRoot() ? this.t.wholeVault : folder.path;
  }

  override onChooseItem(folder: TFolder): void {
    this.chosen(folder.isRoot() ? wholeVault : folder.path);
  }
}

interface Confirmation {
  title: string;
  body: string;
  cancel: string;
  confirm: string;
}

// Asks before burning in pixelation, which cannot be undone, or keeping clear pixels, which weakens privacy: both are
// risky, so both confirm with a destructive button. Resolves false when the dialog is closed without an answer.
class ConfirmModal extends Modal {
  private answer = false;

  constructor(app: App, private readonly ask: Confirmation, private readonly done: (yes: boolean) => void) {
    super(app);
  }

  override onOpen(): void {
    const { ask } = this;
    this.titleEl.setText(ask.title);
    this.contentEl.createEl('p', { text: ask.body });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(ask.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(ask.confirm).setDestructive().onClick(() => {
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

type ToggleKey = 'editButton' | 'openOnPaste' | 'renamePasted' | 'imageText' | 'showImageTextInReadingView' | 'textAreasOnly';
type ColourKey = 'stepColour' | 'stepInkColour' | `${LineTool}Colour`;

function isSizeKey(key: string): key is 'stepSize' | `${LineTool}Size` {
  return key === 'stepSize' || key === 'highlightSize' || key === 'arrowSize';
}

const isToggleKey = (key: string): key is ToggleKey => key === 'editButton' || key === 'openOnPaste' || key === 'renamePasted'
  || key === 'imageText' || key === 'showImageTextInReadingView' || key === 'textAreasOnly';

// Declared rather than drawn (Obsidian 1.13+), so every row shows up in Obsidian's settings search.
export class SettingsTab extends PluginSettingTab {
  /** The progress line of the Index row while it is drawn. */
  private progressEl: HTMLElement | null = null;
  private wasIndexing = false;
  private readonly indexAvailability = new Set<() => void>();

  constructor(app: App, private readonly plugin: SettingsHost) {
    super(app, plugin);
    // Each note only moves the progress line on; starting and ending swap the Index button for Stop and back.
    plugin.indexing.onChange(() => {
      const state = plugin.indexing.state;
      if (Boolean(state) !== this.wasIndexing) {
        this.wasIndexing = Boolean(state);
        if (this.containerEl.isConnected) this.update();
      } else if (state && this.progressEl) {
        this.progressEl.setText(progressText(strings(), state));
      }
    });
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const t = strings();
    return [
      {
        type: 'group',
        heading: t.settingsOriginals,
        items: [
          this.folderSetting(t),
          this.pixelationSetting(t),
        ],
      },
      {
        type: 'group',
        heading: t.settingsNotes,
        items: [
          { name: t.settingEditButton, desc: t.settingEditButtonDesc, control: { type: 'toggle', key: 'editButton' } },
          {
            name: t.defaultInstructionFormat, desc: t.defaultInstructionFormatDesc,
            control: { type: 'dropdown', key: 'instructionFormat', options: t.instructionFormats },
          },
          {
            name: t.templates, desc: t.templatesDesc,
            render: (setting) => {
              setting.setName(t.templates).setDesc(t.templatesDesc)
                .addButton((button) => button.setButtonText(t.manageTemplates).onClick(() => {
                  new TemplateSettingsModal(this.app, t, this.plugin.settings.documentationTemplates, async (documentationTemplates) => {
                    await this.plugin.saveData({ ...this.plugin.settings, documentationTemplates });
                    this.plugin.settings.documentationTemplates = documentationTemplates;
                  }).open();
                }));
            },
          },
        ],
      },
      { type: 'group', heading: t.settingsImageText, items: this.imageTextSettings(t) },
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
      ...(['highlight', 'arrow'] as const).map((tool): SettingDefinitionItem => ({
        type: 'group',
        heading: t.settingsLine[tool],
        items: [
          {
            name: t.menuSize,
            desc: t.settingLineDesc,
            control: { type: 'dropdown', key: `${tool}Size`, options: t.stepSizeName },
          },
          this.colourSetting(t, t.menuColour, t.settingLineDesc, `${tool}Colour`),
        ],
      })),
      { type: 'group', heading: t.settingsShortcuts, items: this.shortcutSettings(t) },
    ];
  }

  override getControlValue(key: string): unknown {
    if (key === 'instructionFormat') return this.plugin.settings.instructionFormat;
    if (isSizeKey(key)) return this.plugin.settings[key];
    if (key === 'imageTextLanguage') return this.plugin.settings.imageTextLanguage;
    if (key === 'indexHere') return this.plugin.indexing.here();
    return isToggleKey(key) ? this.plugin.settings[key] : undefined;
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'instructionFormat') {
      if (!isInstructionFormat(value)) return;
      this.plugin.settings.instructionFormat = value;
      await this.plugin.saveSettings();
      return;
    }
    if (isSizeKey(key)) {
      if (!isStepSize(value)) return;
      this.plugin.settings[key] = value;
      await this.plugin.saveSettings();
      return;
    }
    if (key === 'imageTextLanguage') {
      if (!isSecondLanguage(value)) return;
      this.plugin.settings.imageTextLanguage = value;
      await this.plugin.saveSettings();
      // The Language data row lists what the new language needs.
      this.update();
      return;
    }
    if (key === 'indexHere') {
      if (typeof value === 'boolean') {
        this.plugin.indexing.setHere(value);
        this.refreshIndexAvailability();
      }
      return;
    }
    if (!isToggleKey(key) || typeof value !== 'boolean') return;
    this.plugin.settings[key] = value;
    await this.plugin.saveSettings();
    // Shows or hides the rows that depend on recognition being on.
    if (key === 'imageText') this.update();
    // Existing sections change only through the Index preview, never all at once in the background (ADR 0018).
    if (key === 'textAreasOnly' && this.plugin.indexing.here()) void this.plugin.indexing.start();
  }

  // A text field and an Apply button: renaming the folder may move Originals, so it waits for a click.
  private folderSetting(t: Strings): SettingDefinition {
    return {
      name: t.settingFolder,
      desc: t.settingFolderDesc,
      render: (setting) => {
        let folderInput = this.plugin.settings.originalsFolder;
        setting.setName(t.settingFolder).setDesc(t.settingFolderDesc)
          .addText((text) => text.setPlaceholder(defaultSettings.originalsFolder).setValue(folderInput)
            .onChange((value) => { folderInput = value; }))
          .addButton((button) => button.setButtonText(t.settingFolderApply).onClick(() => void this.applyFolder(t, folderInput)));
      },
    };
  }

  // The pixelation mode, and beneath it what the Originals of this vault give away: drawn only when there is something to say.
  private pixelationSetting(t: Strings): SettingDefinition {
    const { plugin } = this;
    return {
      name: t.settingPixelation,
      desc: t.settingPixelationDesc,
      render: (setting) => {
        const { settings } = plugin;
        setting.setName(t.settingPixelation).setDesc(t.settingPixelationDesc)
          .addDropdown((dropdown) => dropdown
            .addOptions({ secure: t.pixelationSecure, reversible: t.pixelationReversible })
            .setValue(settings.pixelation)
            .onChange((value) => {
              if (isPixelation(value)) void this.choosePixelation(value);
            }));
        // Placed now and shown once the count is in, so the dropdown doesn't jump aside when it appears.
        let clear: ClearOriginals | null = null;
        let burnIn: HTMLElement | undefined;
        setting.addButton((button) => {
          burnIn = button.setButtonText(t.burnConfirm).onClick(() => {
            if (clear) void this.offerBurnIn(clear);
          }).buttonEl;
          burnIn.hide();
        });
        const warning = setting.descEl.createDiv({ cls: 'editable-screenshots-warning' });
        warning.hide();
        void plugin.store.clearOriginals().then((found) => {
          clear = found;
          const secure = settings.pixelation === 'secure';
          if (secure && !found.count && !found.skipped) return;
          setIcon(warning.createSpan({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
          const description = secure ? (found.count ? t.clearOriginalsWarning(found.count) : '')
            : t.reversibleWarning(settings.originalsFolder, found.count);
          warning.createSpan({ text: [description, found.skipped ? t.skippedFormats(found.skipped) : ''].filter(Boolean).join(' ') });
          warning.show();
          if (secure && found.count) burnIn?.show();
        });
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

  private imageTextSettings(t: Strings): SettingDefinition[] {
    const auto = languageForInterface(getLanguage());
    const languages: Record<string, string> = {
      auto: t.languageAuto(auto && auto !== 'eng' ? ocrLanguages.find(({ code }) => code === auto)?.name ?? null : null),
      none: t.languageNone,
    };
    for (const { code, name } of ocrLanguages) if (code !== 'eng') languages[code] = name;
    // Display and removal also apply to existing Image text sections while recognition is off.
    const on = () => this.plugin.settings.imageText;
    return [
      { name: t.settingImageText, desc: t.settingImageTextDesc, control: { type: 'toggle', key: 'imageText' } },
      {
        name: t.settingShowImageTextInReadingView,
        desc: t.settingShowImageTextInReadingViewDesc,
        control: { type: 'toggle', key: 'showImageTextInReadingView' },
      },
      { ...this.foldersSetting(t), visible: on },
      { name: t.settingTextAreasOnly, desc: t.settingTextAreasOnlyDesc, control: { type: 'toggle', key: 'textAreasOnly' }, visible: on },
      {
        name: t.settingImageTextLanguage,
        desc: t.settingImageTextLanguageDesc,
        control: { type: 'dropdown', key: 'imageTextLanguage', options: languages },
        visible: on,
      },
      { name: t.settingIndexHere, desc: t.settingIndexHereDesc, control: { type: 'toggle', key: 'indexHere' }, visible: on },
      {
        name: t.settingIndexNow,
        desc: t.settingIndexNowDesc,
        // A run keeps its Stop button even if recognition is turned off meanwhile.
        visible: () => on() || Boolean(this.plugin.indexing.state),
        render: (setting) => {
          const state = this.plugin.indexing.state;
          setting.setName(t.settingIndexNow).setDesc(t.settingIndexNowDesc);
          this.progressEl = state
            ? setting.descEl.createDiv({ cls: 'editable-screenshots-setting-status', text: progressText(t, state) })
            : null;
          this.progressEl?.setAttr('aria-live', 'polite');
          // Stopping waits for the note being read, so the button goes quiet at once instead of seeming to do nothing.
          if (state) {
            setting.addButton((button) => button.setButtonText(t.stopIndexing).onClick(() => {
              button.setDisabled(true);
              this.plugin.indexing.stop();
            }));
            return;
          }
          const status = setting.descEl.createDiv({
            cls: 'editable-screenshots-setting-status', attr: { 'aria-live': 'polite' },
          });
          let refresh = () => {};
          setting.addButton((button) => {
            button.setButtonText(t.indexImages).setCta().onClick(() => void this.plugin.indexing.start());
            refresh = () => {
              const blocker = this.plugin.indexing.startBlocker(t);
              status.setText(blocker ?? '');
              button.setDisabled(blocker !== null);
            };
          });
          refresh();
          this.indexAvailability.add(refresh);
          return () => { this.indexAvailability.delete(refresh); };
        },
      },
      {
        name: t.settingLanguageData,
        desc: t.settingLanguageDataDesc,
        visible: on,
        render: (setting) => {
          setting.setName(t.settingLanguageData).setDesc(t.settingLanguageDataDesc)
            .addButton((button) => button.setButtonText(t.importLanguageData)
              .onClick(() => void this.plugin.indexing.importLanguageData().then(() => this.update())));
          const status = setting.descEl.createDiv({ cls: 'editable-screenshots-setting-status' });
          void this.plugin.indexing.languageData().then(({ ready, missing }) => {
            const list = new Intl.ListFormat(getLanguage(), { type: 'conjunction' });
            if (ready.length) status.createDiv({ text: t.languageDataReady(list.format(ready)) });
            if (missing.length) status.createDiv({ text: t.languageDataMissing(list.format(missing)) });
          });
        },
      },
      {
        name: t.settingRemoveImageText,
        desc: t.settingRemoveImageTextDesc,
        render: (setting) => {
          setting.setName(t.settingRemoveImageText).setDesc(t.settingRemoveImageTextDesc)
            .addButton((button) => button.setButtonText(t.removeFromAllNotes).onClick(() => void this.plugin.indexing.remove()));
        },
      },
    ];
  }

  private refreshIndexAvailability(): void {
    for (const refresh of this.indexAvailability) refresh();
  }

  // The Indexed folders, each with a remove button, and a button that adds one.
  private foldersSetting(t: Strings): SettingDefinition {
    const { plugin } = this;
    return {
      name: t.settingIndexedFolders,
      desc: t.settingIndexedFoldersDesc,
      render: (setting) => {
        const list = setting.descEl.createDiv({ cls: 'editable-screenshots-folders' });
        const draw = () => {
          this.refreshIndexAvailability();
          list.empty();
          const folders = plugin.settings.indexedFolders;
          if (!folders.length) list.createDiv({ cls: 'editable-screenshots-folders-none', text: t.settingIndexedFoldersNone });
          for (const folder of folders) {
            new Setting(list).setName(folder === wholeVault ? t.wholeVault : folder)
              .addExtraButton((button) => button.setIcon('x').setTooltip(t.removeFolder).onClick(async () => {
                plugin.settings.indexedFolders = folders.filter((other) => other !== folder);
                await plugin.saveSettings();
                draw();
              }));
          }
        };
        setting.setName(t.settingIndexedFolders).setDesc(t.settingIndexedFoldersDesc);
        setting.descEl.appendChild(list);
        draw();
        setting.addButton((button) => button.setButtonText(t.addFolder).onClick(() => {
          new FolderModal(this.app, t, (folder) => {
            plugin.settings.indexedFolders = tidyFolders([...plugin.settings.indexedFolders, folder]);
            void plugin.saveSettings().then(draw);
          }).open();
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
    const { preferences } = this.plugin;
    const selects = new Map<ToolId, HTMLSelectElement>();
    let duplicateKey: HTMLElement | undefined;
    const duplicateLabel = () => preferences.duplicateShortcut ? shortcutLabel(t, duplicateCode) : t.noShortcut;
    // Refresh the other choices in place so changing a shortcut never moves keyboard focus.
    const refresh = (only?: ToolId) => {
      const current = preferences.tools;
      duplicateKey?.setText(duplicateLabel());
      const owners = new Map(current.filter((tool) => tool.code).map((tool) => [shortcutId(tool), tool]));
      for (const tool of current) {
        const select = selects.get(tool.id);
        if (!select || (only && only !== tool.id)) continue;
        const key = shortcutId(tool);
        const previous = select.querySelector(`option[value="${duplicateCode}"]`);
        if (key !== duplicateCode) previous?.remove();
        else if (!previous) select.createEl('option', { value: key, text: shortcutLabel(t, key) });
        select.value = key;
        for (const option of Array.from(select.options)) {
          const owner = owners.get(option.value);
          const shortcut = shortcutChoices.get(option.value);
          if (!shortcut) continue;
          const label = shortcutLabel(t, shortcut.code, shortcut.shift);
          const taken = owner && owner.id !== tool.id;
          option.disabled = !!taken;
          option.text = taken ? `${label} · ${owner.label(t)}` : label;
        }
      }
    };
    const rows: SettingDefinition[] = [{
      name: t.toolShortcuts, desc: t.toolShortcutsDesc,
      render: (setting) => {
        setting.setName(t.toolShortcuts).setDesc(t.toolShortcutsDesc).addButton((button) => {
          button.setButtonText(t.resetShortcuts).onClick(() => {
            preferences.resetShortcuts();
            refresh();
          });
        });
      },
    }];
    for (const tool of tools) {
      if (tool.id === 'select') continue;
      const name = tool.label(t);
      const desc = t.defaultShortcut(toolKeys(t, tool) ?? t.noShortcut);
      rows.push({
        name, desc,
        render: (setting) => {
          setting.setName(name).setDesc(desc).addDropdown((dropdown) => {
            const select = dropdown.selectEl;
            select.setAttribute('aria-label', name);
            select.addClass('editable-screenshots-shortcut');
            dropdown.addOption('', t.noShortcut);
            for (const id of shortcutChoices.keys()) dropdown.addOption(id, '');
            selects.set(tool.id, select);
            refresh(tool.id);
            dropdown.onChange((value) => {
              preferences.setShortcut(tool.id, value);
              refresh();
            });
          });
          return () => { selects.delete(tool.id); };
        },
      });
    }
    rows.push(
      row(t.shortcutSelect, [t.keyEscape]),
      row(t.shortcutUndo, [shortcutLabel(t, undoCode)]),
      row(t.shortcutRedo, [shortcutLabel(t, undoCode, true), shortcutLabel(t, redoCode)]),
      row(t.shortcutCycle, [t.keyTab, `${t.keyShift}+${t.keyTab}`]),
      row(t.extendSelection, [`${t.keyShift}+${t.keySpace}`]),
      row(t.selectAllMarks, [shortcutLabel(t, selectAllCode)]),
      row(t.copyMarks, [shortcutLabel(t, 'KeyC')]),
      row(t.pasteMarks, [shortcutLabel(t, 'KeyV')]),
      {
        name: t.duplicateMarks,
        render: (setting) => {
          setting.setName(t.duplicateMarks);
          setting.controlEl.addClass('editable-screenshots-keys');
          duplicateKey = setting.controlEl.createEl('kbd', { text: duplicateLabel() });
          return () => { duplicateKey = undefined; };
        },
      },
      row(t.shortcutMove, [t.keyArrows]),
      row(t.shortcutResize, [`${altLabel(t)}+${t.keyArrows}`]),
      row(t.shortcutPlace, [t.keySpace]),
      row(t.shortcutMenu, menuKeys(t)),
      row(t.shortcutDelete, deleteKeys.map((key) => (key === 'Delete' ? t.keyDelete : t.keyBackspace))),
      row(t.shortcutSave, [shortcutLabel(t, saveCode), t.keyEnter]),
    );
    return rows;
  }

  private confirm(ask: Confirmation): Promise<boolean> {
    return new Promise((resolve) => new ConfirmModal(this.app, ask, resolve).open());
  }

  // Keeping clear pixels weakens privacy, so it waits for a yes; turning Secure on offers to burn in what is still clear.
  private async choosePixelation(value: Pixelation): Promise<void> {
    const { plugin } = this;
    const t = strings();
    if (value === plugin.settings.pixelation) return;
    if (value === 'reversible' && !(await this.confirm({
      title: t.reversibleTitle,
      body: t.reversibleBody(plugin.settings.originalsFolder),
      cancel: t.reversibleKeep,
      confirm: t.reversibleConfirm,
    }))) {
      this.update();
      return;
    }
    plugin.settings.pixelation = value;
    await plugin.saveSettings();
    if (value === 'secure') {
      const clear = await plugin.store.clearOriginals();
      if (clear.count) await this.offerBurnIn(clear);
    }
    this.update();
  }

  private async offerBurnIn(clear: ClearOriginals): Promise<void> {
    const t = strings();
    const burn = await this.confirm({
      title: t.burnTitle, body: t.burnBody(clear.count), cancel: t.burnSkip, confirm: t.burnConfirm,
    });
    if (!burn) return;
    const { burned, failed, skipped } = await this.plugin.store.burnIn(clear);
    new Notice(t.burnDone(burned));
    if (skipped) new Notice(t.skippedFormats(skipped));
    if (failed) new Notice(t.burnFailed);
    this.update();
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
    const folders = await plugin.store.originalsFolders(current);
    const move = folders.length
      ? await new Promise<boolean | null>((resolve) => new MoveOriginalsModal(this.app, t, folders.length, current, name, resolve).open())
      : false;
    if (move === null) return;
    plugin.settings.originalsFolder = name;
    await plugin.saveSettings();
    if (move) {
      const { moved, conflicts, failed } = await plugin.store.moveOriginalsFolders(current, name);
      new Notice(t.moveDone(moved));
      if (conflicts) new Notice(t.moveConflicts(conflicts));
      if (failed) new Notice(t.moveFailed);
    } else {
      // Say where Originals go from now on, and that the old ones stay.
      new Notice(folders.length ? t.folderChangedKept(name, current) : t.folderChanged(name));
    }
    // The Pixelation warning names the folder.
    this.update();
  }
}

function progressText(t: Strings, state: IndexingState): string {
  return state.downloading ? t.languageDownloading : t.indexing(Math.min(state.done + 1, state.total), state.total);
}
