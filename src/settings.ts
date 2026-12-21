import {
  App, ButtonComponent, DropdownComponent, FuzzySuggestModal, Modal, Notice, PluginSettingTab, Setting, TFolder,
  TextComponent, getLanguage, setIcon, type Plugin, type SettingDefinition, type SettingDefinitionItem,
} from 'obsidian';
import { baseName, isVaultFolderPath, validFolderName } from './files';
import { readPresets, type AnnotationPreset } from './annotationPresets';
import { readTemplates, type DocumentationTemplate } from './documentationTemplates';
import { TemplateSettingsModal } from './templateModal';
import type { EditorPreferences } from './editorPreferences';
import {
  batchLocations, batchMeter, changedSinceReview, deferralNotice, includedAfterRescan, nextReviewSummary, rescannedPreviews, returningOriginals, reviewScope,
  previewChoice, previewExceptions, repeatableFolders, showBurnInPaths, showBurnInReview, showProblemPath,
} from './burnInReview';
import { markSetting } from './markSettings';
import { PixelationPreview, type PreviewExit, type PreviewItem, type PreviewOutcome } from './pixelationPreview';
import { ReviewNavigation, searchThreshold } from './reviewSearch';
import { deferScreenshots, deferPreviousFolders, type BurnInResult, type BurnInReview, type ClearOriginals, type ScreenshotStore } from './store/store';
import { defaultLineStyle, type LineStyle, type LineTool } from './lineStyle';
import { strings, type Strings } from './i18n';
import { defaultInstructionFormat, isInstructionFormat, type InstructionFormat } from './instructions';
import { isSecondLanguage, languageForInterface, ocrLanguages, type SecondLanguage } from './ocr/languages';
import type { IndexingRun, IndexingState, LanguageImport } from './ocr/indexingRun';
import { tidyFolders, wholeVault } from './ocr/scope';
import {
  altLabel, deleteKeys, duplicateCode, menuKeys, redoKeys, saveCode, selectAllCode, shortcutChoices, shortcutId, shortcutLabel, toolKeys, tools, undoCode,
  type ToolId,
} from './keys';
import { defaultStepStyle, isColour, isStepSize, type StepSize, type StepStyle } from './stepStyle';

export type Pixelation = 'secure' | 'reversible';

export interface Settings {
  annotationPresets: AnnotationPreset[];
  documentationTemplates: DocumentationTemplate[];
  instructionFormat: InstructionFormat;
  /** Name of the folder beside each edited image that keeps its Original and marks. */
  originalsFolder: string;
  /** Exact vault paths retained for privacy checks when the folder name changes. */
  previousOriginalsFolders: readonly string[];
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
  previousOriginalsFolders: [],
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
    previousOriginalsFolders: Array.isArray(stored.previousOriginalsFolders)
      ? [...new Set(stored.previousOriginalsFolders.filter(isVaultFolderPath))]
      : [],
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

// Obsidian's optional desktop command isn't part of its public typings.
export function revealFile(app: App) {
  const desktop = app as App & { showInFolder?: (path: string) => void | Promise<void> };
  return typeof desktop.showInFolder === 'function' ? desktop.showInFolder.bind(desktop) : undefined;
}

interface Confirmation {
  title: string;
  body: string;
  cancel: string;
  confirm: string;
}

// Asks before keeping clear pixels, which weakens privacy.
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
      .addButton((button) => {
        button.setButtonText(ask.confirm).setDestructive().onClick(() => {
          this.answer = true;
          this.close();
        });
      });
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}

// Keep the scope controls and keyboard focus in place while replacing the entire approval inventory.
class BurnInModal extends Modal {
  private answer: BurnInReview | null = null;
  private excluded: readonly string[] = [];
  private navigation?: ReviewNavigation;

  constructor(app: App, private readonly full: BurnInReview, private readonly switched: boolean,
    private readonly t: Strings, private readonly last: BurnInResult | null,
    private readonly previews: PreviewSession,
    private readonly done: (approved: BurnInReview | null, focusRescan: boolean) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, full, t } = this;
    this.titleEl.setText(t.burnTitle);
    const body = contentEl.createEl('p');
    const deferred = new Set<string>();
    const shots = new Map<string, { original: string; count: number }>();
    const navigation = new ReviewNavigation(full.count >= searchThreshold);
    this.navigation = navigation;
    for (const path of previewExceptions(full.folders, this.previews.unresolved).failed) navigation.outcomes.set(path, 'failed');
    const previous = full.folders.filter((folder) => folder.previous);
    let exclusions: HTMLElement | undefined;
    let updateShortcut: ((selected: number) => void) | undefined;
    const hasFolders = previous.length > 0;
    const folders: { input: HTMLInputElement; folder: string; count: number; state: HTMLElement; sync: () => void }[] = [];
    if (hasFolders || navigation.searchable) {
      this.modalEl.addClass('editable-screenshots-wide-review');
      contentEl.addClass('has-scope-controls');
    }
    if (hasFolders) {
      contentEl.addClass('has-folder-controls');
      const header = contentEl.createDiv({ cls: 'editable-screenshots-defer-header' });
      const help = header.createDiv({
        cls: 'editable-screenshots-defer-help', text: t.deferHelp, attr: { id: 'defer-' + crypto.randomUUID() },
      });
      help.append(' ' + t.deferWarning);
      exclusions = help.createDiv({ cls: 'editable-screenshots-exclusions', attr: { id: 'excluded-' + crypto.randomUUID() } });
      const choices = contentEl.createDiv({ cls: 'editable-screenshots-defer' });
      const repeat = new Set(repeatableFolders(previous, this.previews.repeatable));
      for (const { folder, count } of previous) {
        const label = choices.createEl('label');
        const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-describedby': help.id } });
        input.checked = true;
        const name = label.createSpan({ text: t.includeFolder(folder, count) });
        const state = label.createSpan({ cls: 'editable-screenshots-folder-state' });
        const sync = () => {
          name.setText(!input.checked && count > 1 ? t.includeWholeFolder(folder, count) : t.includeFolder(folder, count));
          input.setAttr('aria-describedby', help.id);
          if (input.checked) deferred.delete(folder);
          else deferred.add(folder);
        };
        folders.push({ input, folder, count, state, sync });
        input.addEventListener('change', () => {
          const match = input.checked ? navigation.deferredMatch : undefined;
          sync();
          update();
          navigation.focusRestoredMatch(match);
        });
      }
      const matched = folders.filter(({ folder }) => repeat.has(folder));
      if (matched.length) {
        const again = new ButtonComponent(header).onClick(() => {
          const pending = matched.filter(({ input }) => input.checked);
          const first = pending[0];
          if (!first || !again.buttonEl.isConnected) return;
          for (const { input, sync } of pending) {
            input.checked = false;
            sync();
          }
          // Rebuild the reviewed write set once, using the same path as a manual change.
          update();
          first.input.focus({ preventScroll: true });
          first.input.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        });
        again.buttonEl.addClass('editable-screenshots-defer-again');
        updateShortcut = (selected) => {
          const pending = matched.filter(({ input }) => input.checked);
          again.buttonEl.toggle(pending.length > 0);
          if (!pending.length) return;
          const count = pending.reduce((sum, item) => sum + item.count, 0);
          again.setButtonText(t.withRemaining(t.deferAgain(pending.length, count), selected - count));
          const names = pending.map(({ folder }) => folder).join('\n');
          again.buttonEl.setAttr('aria-description', names);
          again.buttonEl.title = names;
        };
      }
    }
    exclusions ??= contentEl.createDiv({ cls: 'editable-screenshots-exclusions', attr: { id: 'excluded-' + crypto.randomUUID() } });
    const held = contentEl.createDiv({ cls: 'editable-screenshots-deferred-shots' });
    const status = contentEl.createDiv({ cls: 'editable-screenshots-announcement', attr: { role: 'status' } });
    const update = (initial = false, focusPath?: string) => {
      navigation.capture();
      while (status.nextElementSibling) status.nextElementSibling.remove();
      const review = deferScreenshots(deferPreviousFolders(full, deferred), new Set(shots.keys()));
      updateShortcut?.(review.count);
      held.empty();
      navigation.restoreControls.clear();
      for (const { folder, input, count, state } of folders) {
        state.setText(input.checked ? t.ifDeferred(review.count - count) : t.folderDeferred);
        if (!input.checked) navigation.restoreControls.set(folder, input);
      }
      for (const [path, { original, count }] of shots) {
        const row = held.createDiv();
        row.createEl('bdi', { text: original + ' · ' + t.deferredFiles(count) });
        const action = count > 1 ? t.restoreFrames(count) : t.includeAgain + ' · ' + t.reviewCount(count);
        const restore = new ButtonComponent(row).setButtonText(action);
        navigation.restoreControls.set(original, restore.buttonEl);
        restore.buttonEl.setAttr('aria-label', action + ' · ' + original);
        if (path === focusPath) restore.buttonEl.focus();
        restore.onClick(() => {
          if (!restore.buttonEl.isConnected) return;
          const match = navigation.deferredMatch;
          shots.delete(path);
          update();
          if (!navigation.focusRestoredMatch(match)) contentEl.querySelector<HTMLElement>('.editable-screenshots-verify')?.focus();
        });
      }
      this.excluded = review.deferred;
      const notice = deferralNotice(this.excluded.length, t);
      exclusions?.setText(notice);
      const paths = this.previews.returning;
      const previousCount = includedAfterRescan(review.folders, paths);
      const currentCount = includedAfterRescan(review.folders, paths, 'current');
      const returning = previousCount + currentCount ? t.returningCount(previousCount + currentCount) : '';
      body.setText(t.burnBody(review.folders.some((folder) => folder.screenshots.some((s) => s.totalFrames)), this.switched));
      let approval: ButtonComponent | undefined;
      let exit: ButtonComponent | undefined;
      let active: HTMLElement | undefined;
      const lockReview = () => {
        approval?.setDisabled(true);
        active?.empty();
        exit?.setButtonText(t.endReview);
        for (const button of contentEl.querySelectorAll<HTMLButtonElement>('.editable-screenshots-row-defer')) button.disabled = true;
      };
      const guidance = showBurnInReview(contentEl, review, t, this.last, navigation,
        (deferral) => this.previews.forSource(review, lockReview, {
          endReview: () => this.close(), afterPreview: () => navigation.afterPreview(),
          deferral: (path) => this.previews.requiresRescan ? undefined : deferral(path),
        }),
        this.previews.paths, { paths, previous: previousCount, current: currentCount }, {
          hasScreenshots: shots.size > 0,
          showInventory: () => choice.closeDetails(),
          onOutcome: () => choice.refresh(this.previews.requiresRescan),
          defer: (path, original, count) => {
            if (this.previews.requiresRescan) return;
            shots.set(path, { original, count });
            update(false, path);
          },
        }, revealFile(this.app));
      const choice = previewChoice(contentEl, review.folders, t, this.previews.unresolved, (failed) => {
        if (this.previews.requiresRescan) return;
        const first = folders.find(({ input }) => input.checked);
        for (const { input, sync } of folders) {
          input.checked = false;
          sync();
        }
        for (const [path, shot] of failed) shots.set(path, shot);
        update(false, failed.keys().next().value);
        if (!failed.size) first?.input.focus();
      }, () => updateApproval(), navigation.searchable);
      const canApprove = (): boolean => review.count > 0 && !this.previews.requiresRescan && choice.allows();
      const actions = new Setting(contentEl).setClass('editable-screenshots-write-actions');
      active = actions.nameEl;
      active.id = 'write-count-' + crypto.randomUUID();
      active.setAttr('role', 'status');
      active.addClass('editable-screenshots-write-count');
      const updateApproval = () => {
        approval?.setDisabled(!canApprove());
        actions.nameEl.setText(review.count && !this.previews.requiresRescan ? t.writeScope(review.count, choice.exceptions) : '');
      };
      const confirm = t.burnConfirm(review.count);
      const description = [active.id, guidance, choice.describedBy, notice && exclusions?.id].filter(Boolean).join(' ');
      if (!initial) status.setText([review.count ? reviewScope(review.folders, t) : shots.size ? t.shotsDeferred : t.allDeferred, returning, notice]
        .filter(Boolean).join(' '));
      actions
        .addButton((button) => {
          exit = button.setButtonText(this.previews.requiresRescan ? t.endReview : t.burnSkip).onClick(() => this.close());
          button.buttonEl.setAttr('aria-describedby', description);
          if (initial) button.buttonEl.win.requestAnimationFrame(() => {
            if (button.buttonEl.isConnected) button.buttonEl.focus({ preventScroll: true });
          });
        })
        .addButton((button) => {
          approval = button;
          button.buttonEl.addClass('editable-screenshots-confirm-pixelation');
          button.buttonEl.setAttr('aria-describedby', description);
          button.setButtonText(confirm).setDestructive().onClick(() => {
            if (!canApprove() || !button.buttonEl.isConnected) return;
            this.answer = review;
            this.close();
          });
        });
      if (this.previews.requiresRescan) {
        choice.refresh(true);
        lockReview();
      }
      updateApproval();
      navigation.restore();
    };
    update(true);
  }

  override onClose(): void {
    this.navigation?.disconnect();
    if (!this.answer) this.previews.cancelledExclusions = this.excluded;
    this.contentEl.empty();
    this.done(this.answer, this.previews.requiresRescan || !!this.navigation?.focusRescan);
  }
}

function showStatus(status: HTMLElement, message: string, warning: boolean, paths: string[] = []): void {
  status.empty();
  status.toggleClass('editable-screenshots-warning', warning);
  if (!message) return;
  if (warning) setIcon(status.createSpan({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
  showLocations(status.createDiv({ text: message }), paths);
}

function showLocations(container: HTMLElement, paths: readonly string[]): void {
  if (!paths.length) return;
  const list = container.createEl('ul', { cls: 'editable-screenshots-locations' });
  for (const path of paths) list.createEl('li', { text: path });
}

function locationsFor(clear: ClearOriginals, t: Strings, current: string): string[] {
  return clear.locations.filter(({ count, skipped }) => count || skipped)
    .map(({ folder, count, skipped }) => t.reviewLocation(folder, count, skipped)
      + (baseName(folder) === current ? '' : ' · ' + t.previousFolder));
}

// Asks whether Originals already saved under the old folder name move along. Resolves with the answer,
// or null when the dialog is closed without one.
class MoveOriginalsModal extends Modal {
  private answer: boolean | null = null;

  constructor(app: App, private readonly t: Strings, private readonly clear: ClearOriginals, private readonly from: string,
    private readonly to: string, private readonly refreshed: boolean, private readonly done: (move: boolean | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    this.titleEl.setText(t.moveTitle);
    this.contentEl.addClass('editable-screenshots-move');
    this.contentEl.createEl('p', { text: t.moveBody(this.clear.locations.length, this.from, this.to) });
    this.contentEl.createEl('p', { text: t.moveSkipBody });
    if (this.refreshed) {
      const message = this.clear.count || this.clear.skipped ? t.moveScopeChanged + ' ' + t.movePrivacy : t.moveScopeChanged;
      const paths = this.clear.locations.map(({ folder, count, skipped }) => count || skipped ? t.reviewLocation(folder, count, skipped) : folder);
      showStatus(this.contentEl.createDiv(), message, true, paths);
    } else if (this.clear.count || this.clear.skipped) {
      showStatus(this.contentEl.createDiv(), t.movePrivacy, true, locationsFor(this.clear, t, this.from));
    }
    new Setting(this.contentEl).setClass('editable-screenshots-move-actions')
      .addButton((button) => button.setButtonText(t.cancel).onClick(() => this.close()))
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
const isToggleKey = (key: string): key is ToggleKey => key === 'editButton' || key === 'openOnPaste' || key === 'renamePasted'
  || key === 'imageText' || key === 'showImageTextInReadingView' || key === 'textAreasOnly';

type OriginalsTask = 'batch' | 'folder' | null;

export function folderControls(saved: string, draft: string | null, task: OriginalsTask) {
  const name = draft ?? saved;
  const valid = validFolderName(name);
  return { name, valid, canEdit: task !== 'folder', canApply: !task && valid && name !== saved, waiting: task === 'batch' };
}

// Obsidian may return focus to the document when a modal or a disabled control goes away.
// Other controls, including settings search outside this plugin, keep their place.
export function ownsBatchFocus(batch: HTMLElement, removedFocusedControl = false): boolean {
  const { activeElement, body, documentElement } = batch.ownerDocument;
  return !activeElement || activeElement === body || activeElement === documentElement || batch.contains(activeElement)
    || (removedFocusedControl && activeElement.contains(batch));
}

// An expanding report above a focused setting can push it out of view. Leave controls the
// user already scrolled away from alone, and never move focus back after a vault read.
export function visibleSettingBelow(batch: HTMLElement): Element | null {
  const doc = batch.ownerDocument;
  const control = doc.activeElement;
  if (!control || ownsBatchFocus(batch)) return null;
  const rect = control.getBoundingClientRect();
  if (rect.top < batch.getBoundingClientRect().bottom) return null;
  const hit = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return control.contains(hit) ? control : null;
}

// Rescans keep only paths for navigation and reminders. Always read from the fresh inventory.
export class PreviewSession {
  paths = new Set<string>();
  cancelledExclusions?: readonly string[];
  returning = new Set<string>();
  repeatable: ReadonlySet<string> = new Set();
  private readonly stale = new Set<string>();
  private readonly failures = new Set<string>();

  constructor(private readonly app: App, private readonly store: ScreenshotStore, private readonly t: Strings) {}

  get requiresRescan(): boolean { return this.stale.size > 0; }
  get unresolved(): ReadonlySet<string> { return this.failures; }

  // A retry can recover a read error. Even identical bytes returning cannot renew a stale approval.
  remember(path: string, outcome: PreviewOutcome): PreviewOutcome {
    if (outcome === 'changed') this.stale.add(path);
    if (outcome === 'failed') this.failures.add(path);
    else this.failures.delete(path);
    return this.stale.has(path) ? 'changed' : outcome;
  }

  forSource(source: ClearOriginals | BurnInReview, onStale: () => void, exit: PreviewExit) {
    return (path: string, label: string, returned: PreviewItem['returned'], following: readonly PreviewItem[] = [], full = false) => {
      if (this.requiresRescan && !('folders' in source)) return;
      new PixelationPreview(this.app, this.store, source, { path, label, returned }, following, this.t, (item, outcome) => {
        const status = this.remember(item.path, outcome);
        if (status === 'changed') onStale();
        item.returned(status);
      }, exit, full).open();
    };
  }

  rescan(found: Pick<ClearOriginals, 'pendingPaths' | 'frames'>, folder: string, last: BurnInResult | null): void {
    const hints = [...this.stale, ...this.failures, ...this.paths, ...changedSinceReview(last).keys()];
    const first = this.stale.values().next().value ?? this.failures.values().next().value;
    this.paths = rescannedPreviews(hints, found, folder, first);
    this.matchDeferrals(found, folder, last);
    this.stale.clear();
    // A metadata scan cannot prove that a failed preview now opens.
    const pending = new Set(found.pendingPaths);
    for (const path of this.failures) if (!pending.has(path)) this.failures.delete(path);
  }

  // Direct Review and Rescan both start fully included. Only the exact path reminders carry over.
  matchDeferrals(found: Pick<ClearOriginals, 'pendingPaths' | 'frames'>, folder: string,
    last: Pick<BurnInResult, 'deferred'> | null): void {
    const excluded = this.cancelledExclusions?.length ? this.cancelledExclusions : last?.deferred;
    const prior = excluded ? new Set(excluded) : this.returning;
    const complete = excluded !== undefined || this.repeatable.size === prior.size;
    this.returning = returningOriginals(prior, found);
    // Current-file exclusions are reminders only. A mixed selection cannot be repeated by a folder shortcut.
    const allPrevious = this.returning.size > 0 && !rescannedPreviews(this.returning, found, folder).size;
    this.repeatable = complete && allPrevious && prior.size === this.returning.size ? this.returning : new Set();
    this.cancelledExclusions = undefined;
  }

  clear(result?: Pick<BurnInResult, 'paths'>): void {
    this.paths.clear();
    this.returning.clear();
    this.repeatable = new Set();
    this.cancelledExclusions = undefined;
    this.stale.clear();
    // Permission to proceed without a preview applies to one attempt. A failed write still needs consent.
    if (result) {
      for (const path of result.paths.burned) this.failures.delete(path);
    } else this.failures.clear();
  }
}

// Declared rather than drawn (Obsidian 1.13+), so every row shows up in Obsidian's settings search.
export class SettingsTab extends PluginSettingTab {
  /** The progress line of the Index row while it is drawn. */
  private progressEl: HTMLElement | null = null;
  private removalProgress?: (text: string) => void;
  private importResult?: LanguageImport;
  private importing = false;
  private refreshLanguages?: () => void;
  private indexMode = 'idle';
  private unresolved: string[] = [];
  private changingOriginals: OriginalsTask = null;
  // The text belongs to this tab, not to the temporary input or the saved plugin settings.
  private folderDraft: string | null = null;
  private refreshFolder: (() => void) | null = null;
  private lastBurnIn: BurnInResult | null = null;
  private readonly previews: PreviewSession;
  // Settings can be closed and reopened while an approved batch is still writing.
  private writing: { done: number; total: number; locations: ReturnType<typeof batchLocations> } | null = null;
  private batchView: { progress: (done: number, total: number) => void; finish: () => Promise<void> } | null = null;

  constructor(app: App, private readonly plugin: SettingsHost) {
    super(app, plugin);
    this.previews = new PreviewSession(app, plugin.store, strings());
    // Each note only moves the progress line on; starting and ending swap the Index button for Stop and back.
    plugin.indexing.onChange(() => {
      const state = plugin.indexing.state;
      const mode = state ? ('phase' in state ? state.phase : 'reading') : 'idle';
      if (mode !== this.indexMode) {
        this.indexMode = mode;
        this.update();
      } else if (state) {
        const text = progressText(strings(), state);
        this.progressEl?.setText(text);
        if (mode === 'removing') this.removalProgress?.(text);
      }
    });
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const t = strings();
    return [
      {
        type: 'group', heading: t.settingsNotes,
        items: [
          { name: t.settingOpenOnPaste, desc: t.settingOpenOnPasteDesc, control: { type: 'toggle', key: 'openOnPaste' } },
          { name: t.settingRename, desc: t.settingRenameDesc, control: { type: 'toggle', key: 'renamePasted' } },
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
      {
        type: 'group', heading: t.settingsOriginals,
        items: [this.folderSetting(t), this.pixelationSetting(t)],
      },
      {
        type: 'group', heading: t.settingsMarks,
        items: (['step', 'highlight', 'arrow'] as const).map((tool) => markSetting(this.plugin, defaultSettings, t, tool)),
      },
      {
        type: 'group',
        items: [
          { type: 'page', name: t.settingsImageText, desc: t.imageTextPageDesc, items: this.imageTextSettings(t) },
          { type: 'page', name: t.settingsShortcuts, desc: t.shortcutsPageDesc, items: this.shortcutSettings(t) },
        ],
      },
    ];
  }

  override getControlValue(key: string): unknown {
    if (key === 'instructionFormat') return this.plugin.settings.instructionFormat;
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
    if (key === 'imageTextLanguage') {
      if (!isSecondLanguage(value)) return;
      this.plugin.settings.imageTextLanguage = value;
      this.importResult = undefined;
      await this.plugin.saveSettings();
      // The Language data row lists what the new language needs.
      this.update();
      return;
    }
    if (key === 'indexHere') {
      if (typeof value !== 'boolean') return;
      this.plugin.indexing.setHere(value);
      this.update();
      return;
    }
    if (!isToggleKey(key) || typeof value !== 'boolean') return;
    this.plugin.settings[key] = value;
    await this.plugin.saveSettings();
    // Shows or hides the rows that depend on recognition being on.
    if (key === 'imageText') this.update();
    // Existing sections change only through the Index preview, never all at once in the background (ADR 0018).
    if (key === 'textAreasOnly' && !this.plugin.indexing.setupNeeded()) void this.plugin.indexing.start();
  }

  private setOriginalsTask(task: OriginalsTask): void {
    this.changingOriginals = task;
    this.refreshFolder?.();
  }

  // Wait for Apply before changing the folder. Cancel and Escape both restore the saved name.
  private folderSetting(t: Strings): SettingDefinition {
    return {
      name: t.settingFolder,
      desc: t.settingFolderDesc,
      render: (setting) => {
        setting.setName(t.settingFolder).setDesc(t.settingFolderDesc).setClass('editable-screenshots-folder');
        const text = new TextComponent(setting.controlEl).setPlaceholder(defaultSettings.originalsFolder);
        text.inputEl.setAttr('aria-label', t.settingFolder);
        const apply = new ButtonComponent(setting.controlEl).setButtonText(t.settingFolderApply).setDisabled(true);
        const errorEl = setting.descEl.createDiv({ attr: { role: 'alert', id: 'originals-' + crypto.randomUUID() } });
        const hint = setting.descEl.createDiv({ cls: 'editable-screenshots-folder-wait', attr: {
          role: 'status', id: 'folder-wait-' + crypto.randomUUID(),
        } });
        text.inputEl.setAttr('aria-describedby', errorEl.id + ' ' + hint.id);
        apply.buttonEl.setAttr('aria-describedby', hint.id);
        const errorText = (message: string) => {
          text.inputEl.setAttr('aria-invalid', String(Boolean(message)));
          showStatus(errorEl, message, !!message);
        };
        if (this.unresolved.length) {
          const details = setting.descEl.createEl('details');
          details.createEl('summary', { text: t.moveUnresolved(this.unresolved.length) });
          showLocations(details, this.unresolved);
        }
        const refresh = () => {
          const state = folderControls(this.plugin.settings.originalsFolder, this.folderDraft, this.changingOriginals);
          if (text.getValue() !== state.name) text.setValue(state.name);
          text.setDisabled(!state.canEdit);
          apply.setDisabled(!state.canApply);
          const message = state.waiting ? t.folderWait
            : state.canApply && !errorEl.textContent ? t.folderDraft(this.plugin.settings.originalsFolder) : '';
          if (hint.textContent !== message) hint.setText(message);
        };
        this.refreshFolder = refresh;
        refresh();
        if (!validFolderName(text.getValue())) errorText(t.settingFolderInvalid);
        text.onChange((name) => {
          this.folderDraft = name === this.plugin.settings.originalsFolder ? null : name;
          errorText(validFolderName(name) ? '' : t.settingFolderInvalid);
          refresh();
        });
        apply.onClick(async () => {
          if (this.changingOriginals || apply.buttonEl.disabled) return;
          this.setOriginalsTask('folder');
          errorText('');
          apply.setButtonText(t.folderChecking);
          try {
            const conflict = await this.applyFolder(t, text.getValue(), () => apply.setButtonText(t.folderMoving));
            if (conflict) {
              errorText(t.folderConflict(conflict));
            } else {
              this.folderDraft = null;
            }
          } catch (error) {
            console.error('Editable Screenshots: could not change the Originals folder', error);
            errorText(t.folderChangeFailed);
          } finally {
            this.setOriginalsTask(null);
            apply.setButtonText(t.settingFolderApply);
            if (text.inputEl.isConnected) text.inputEl.focus();
          }
        });
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.isComposing && !apply.buttonEl.disabled) {
            event.preventDefault();
            apply.buttonEl.click();
          }
        });
        return () => {
          if (this.refreshFolder === refresh) this.refreshFolder = null;
        };
      },
    };
  }

  private pixelationSetting(t: Strings): SettingDefinition {
    return {
      name: t.settingPixelation, aliases: [t.existingOriginals, t.reviewBurn, t.checkAgain],
      desc: t.settingPixelationDesc,
      render: (setting) => this.renderPixelation(setting, t),
    };
  }

  private renderPixelation(setting: Setting, t: Strings): () => void {
    const { settings, store } = this.plugin;
    setting.setName(t.settingPixelation).setDesc(t.settingPixelationDesc).setClass('editable-screenshots-pixelation');
    const mode = new DropdownComponent(setting.controlEl)
      .addOptions({ secure: t.pixelationSecure, reversible: t.pixelationReversible }).setValue(settings.pixelation);
    mode.selectEl.setAttr('aria-label', t.settingPixelation);
    const existing = setting.settingEl.createDiv({ cls: 'editable-screenshots-existing' });
    const heading = existing.createDiv({ cls: 'editable-screenshots-outcome-heading' });
    heading.createDiv({ text: t.existingOriginals });
    const controls = heading.createDiv({ cls: 'editable-screenshots-existing-actions' });
    const action = new ButtonComponent(controls);
    const again = new ButtonComponent(controls).setButtonText(t.checkAgain).setTooltip(t.rescanHint);
    const breakdown = heading.createDiv({
      cls: 'editable-screenshots-next-review', attr: { id: 'next-review-' + crypto.randomUUID() },
    });
    const describeReview = (text = '') => {
      breakdown.setText(text);
      breakdown.toggle(!!text);
      if (text) action.buttonEl.setAttr('aria-describedby', breakdown.id);
      else action.buttonEl.removeAttribute('aria-describedby');
    };
    const rescanNote = heading.createDiv({
      cls: 'editable-screenshots-rescan-note', attr: { id: 'rescan-' + crypto.randomUUID() },
    });
    const describeRescan = (replacesReport: boolean) => {
      const stale = this.previews.requiresRescan;
      rescanNote.setText([stale ? t.rescanRequired : '', replacesReport ? t.rescanReport : ''].filter(Boolean).join(' '));
      rescanNote.toggle(replacesReport || stale);
      if (replacesReport || stale) again.buttonEl.setAttr('aria-describedby', rescanNote.id);
      else again.buttonEl.removeAttribute('aria-describedby');
    };
    describeRescan(false);
    const meter = batchMeter(existing, t);
    const status = existing.createDiv({ cls: 'editable-screenshots-setting-status', attr: { role: 'status', tabindex: '-1' } });
    const folders = existing.createEl('details', { cls: 'editable-screenshots-batch-folders' });
    folders.hide();
    const completion = existing.createDiv({
      cls: 'editable-screenshots-announcement editable-screenshots-completion',
      attr: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
    });
    const report = existing.createDiv({ cls: 'editable-screenshots-outcome' });
    const title = report.createDiv({
      cls: 'editable-screenshots-outcome-title', attr: { role: 'heading', 'aria-level': '3', tabindex: '-1' },
    });
    const paths = report.createDiv();
    let resultSummary = '';
    const showReport = (found: ClearOriginals | null) => {
      const result = this.lastBurnIn;
      describeReview(result && found && !this.previews.requiresRescan ? nextReviewSummary(result, found.pendingPaths, t) : '');
      describeRescan(!!result);
      completion.empty();
      if (!result && !found?.count && !found?.skipped) {
        report.hide();
        return;
      }
      const historical = this.previews.requiresRescan;
      const heading = result ? t.lastBurn(result.burned, result.confirmed) : t.filesToReview;
      title.setText(historical ? (result ? t.previousReport + ' · ' + heading : t.previousInventory) : heading);
      const preview = found ? this.previews.forSource(found, blockReview, { rescan: again.buttonEl }) : undefined;
      const outstanding = showBurnInPaths(paths, result, found, t, settings.originalsFolder, revealFile(this.app),
        historical ? 'historical' : preview, this.previews.paths, this.previews.returning);
      resultSummary = [title.textContent, outstanding?.summary].filter(Boolean).join('. ');
      if (outstanding) title.setAttr('aria-describedby', outstanding.id);
      else title.removeAttribute('aria-describedby');
      report.show();
    };
    report.hide();
    const beginWriting = (locations: ReturnType<typeof batchLocations>) => {
      mode.setDisabled(true);
      again.setDisabled(true);
      action.setDisabled(true).buttonEl.hide();
      describeReview();
      describeRescan(false);
      completion.empty();
      report.hide();
      showStatus(status, t.keepPrivate, true);
      folders.empty();
      folders.createEl('summary', { text: locations.summary });
      showLocations(folders, locations.paths);
      folders.open = locations.paths.length <= 3;
      folders.show();
    };
    // A redraw or mode change can overtake a vault scan. Only the latest result may offer a burn-in.
    let scan = 0;
    let clear: ClearOriginals | null = null;
    const blockReview = () => {
      action.setDisabled(true);
      showReport(clear);
    };
    const review = async (found: ClearOriginals, switched = false) => {
      if (this.changingOriginals || this.previews.requiresRescan) return;
      this.setOriginalsTask('batch');
      const current = scan;
      const stillOpen = () => current === scan && existing.isConnected;
      let cancelled = false;
      let focusRescan = false;
      again.setDisabled(true);
      action.setDisabled(true).setButtonText(t.preparingReview);
      mode.setDisabled(true);
      try {
        const batch = await store.reviewBurnIn(found, (done, total) => {
          if (stillOpen()) meter.show(false, done, total);
        });
        meter.hide();
        if (!stillOpen()) return;
        if (!batch.count) {
          // A metadata-only scan cannot reproduce a failed image read. Keep these paths until the user rescans.
          clear = null;
          this.lastBurnIn = null;
          action.buttonEl.hide();
          showStatus(status, t.reviewUnavailable, true);
          showReport({ ...found, count: 0, pendingPaths: [], unverifiedPaths: batch.unchecked,
            issues: batch.issues, skipped: batch.unchecked.length });
          if (ownsBatchFocus(existing)) status.focus();
          return;
        }
        this.previews.matchDeferrals(found, this.plugin.settings.originalsFolder, this.lastBurnIn);
        const approved = await new Promise<BurnInReview | null>((resolve) =>
          new BurnInModal(this.app, batch, switched, t, this.lastBurnIn, this.previews, (answer, rescan) => {
            focusRescan = rescan;
            resolve(answer);
          }).open());
        cancelled = !approved;
        if (!approved || !stillOpen() || this.previews.requiresRescan) return;
        const locations = batchLocations(approved.folders, t);
        beginWriting(locations);
        try {
          this.lastBurnIn = await store.burnIn(approved, (done, total) => {
            this.writing = { done, total, locations };
            this.batchView?.progress(done, total);
          });
          this.previews.clear(this.lastBurnIn);
        } finally {
          this.writing = null;
          await this.batchView?.finish();
        }
      } finally {
        this.setOriginalsTask(null);
        again.setDisabled(false);
        if (this.previews.requiresRescan) blockReview();
        else action.setDisabled(false);
        mode.setDisabled(false);
        if (clear) action.setButtonText(t.reviewTargets(clear.count));
        if (cancelled && stillOpen() && clear) {
          if (focusRescan) again.buttonEl.focus();
          else action.buttonEl.focus({ preventScroll: true });
        }
      }
    };
    const check = async (offer = false, refresh = false) => {
      const current = ++scan;
      const folder = settings.originalsFolder;
      const focusedRescan = again.buttonEl === existing.ownerDocument.activeElement;
      clear = null;
      again.setDisabled(true);
      action.buttonEl.hide();
      describeReview();
      showStatus(status, t.checkingOriginals(folder), false);
      let found: ClearOriginals;
      try {
        found = await store.clearOriginals(settings.previousOriginalsFolders);
      } catch {
        if (current !== scan) return;
        showStatus(status, t.checkOriginalsFailed, true, [folder, ...settings.previousOriginalsFolders]);
        // A failed refresh cannot replace a historical report or its reference paths.
        if (this.lastBurnIn && !this.previews.requiresRescan) showReport(null);
        again.setDisabled(false);
        if (refresh && focusedRescan && ownsBatchFocus(existing, true)) again.buttonEl.focus({ preventScroll: true });
        return;
      }
      if (current !== scan || folder !== settings.originalsFolder) return;
      if (refresh) {
        this.previews.rescan(found, folder, this.lastBurnIn);
        this.lastBurnIn = null;
      }
      again.setDisabled(false);
      const { count, skipped } = found;
      const secure = settings.pixelation === 'secure';
      const messages: string[] = [];
      if (!secure && (!count || this.lastBurnIn)) messages.push(t.reversibleWarning(folder));
      if (!this.lastBurnIn) {
        if (count) messages.push(t.clearOriginalsWarning(count));
        else if (secure) messages.push(skipped ? t.skippedFormats : t.originalsChecked);
      }
      showStatus(status, messages.join(' '), !secure || !!count || !!skipped,
        count && !this.lastBurnIn ? locationsFor(found, t, folder) : []);
      showReport(found);
      if (refresh && ownsBatchFocus(existing)) status.focus({ preventScroll: true });
      if (count) {
        clear = found;
        action.setButtonText(t.reviewTargets(count)).setDisabled(this.previews.requiresRescan).buttonEl.show();
        if (offer && secure) await review(found, true);
      }
    };
    action.onClick(() => clear ? review(clear) : undefined);
    again.onClick(() => check(false, true));
    mode.onChange(async (value) => {
      if (!isPixelation(value) || value === settings.pixelation) return;
      if (this.changingOriginals) {
        mode.setValue(settings.pixelation);
        return;
      }
      if (value === 'reversible' && !(await this.confirm({
        title: t.reversibleTitle, body: t.reversibleBody(settings.originalsFolder),
        cancel: t.reversibleKeep, confirm: t.reversibleConfirm,
      }))) {
        mode.setValue(settings.pixelation);
        return;
      }
      const previous = settings.pixelation;
      mode.setDisabled(true);
      again.setDisabled(true);
      action.buttonEl.hide();
      scan++;
      settings.pixelation = value;
      try {
        await this.plugin.saveSettings();
        setting.setErrorMessage(null);
      } catch {
        settings.pixelation = previous;
        mode.setValue(previous);
        setting.setErrorMessage(t.modeSaveFailed);
      } finally {
        mode.setDisabled(false);
      }
      if (setting.settingEl.isConnected) await check(previous === 'reversible' && settings.pixelation === 'secure');
    });
    // The view that started the write may have closed. Deliver both progress and completion to the current one.
    const view = {
      progress: (done: number, total: number) => meter.show(true, done, total),
      finish: async () => {
        const visible = visibleSettingBelow(existing);
        // Removing the focused folder disclosure can send focus to the surrounding settings pane.
        const followedProgress = folders.contains(existing.ownerDocument.activeElement);
        meter.hide();
        folders.hide();
        folders.empty();
        if (!existing.isConnected) return;
        await check();
        action.setDisabled(false);
        mode.setDisabled(false);
        if (!title.isConnected || !this.lastBurnIn) return;
        if (ownsBatchFocus(existing, followedProgress)) {
          title.focus();
          // Keep the new scope beside the focused result, even in a long report.
          if (breakdown.offsetHeight) heading.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        } else {
          completion.setText(resultSummary);
          if (visible && visible === existing.ownerDocument.activeElement) {
            visible.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
          }
        }
      },
    };
    this.batchView = view;
    if (this.writing) {
      beginWriting(this.writing.locations);
      view.progress(this.writing.done, this.writing.total);
    } else {
      void check();
    }
    // Obsidian reuses the setting row on update and only clears its own description and controls.
    return () => {
      scan++;
      if (this.batchView === view) this.batchView = null;
      existing.remove();
    };
  }

  private imageTextSettings(t: Strings): SettingDefinitionItem[] {
    const auto = languageForInterface(getLanguage());
    const languages: Record<string, string> = {
      auto: t.languageAuto(auto && auto !== 'eng' ? ocrLanguages.find(({ code }) => code === auto)?.name ?? null : null),
      none: t.languageNone,
    };
    for (const { code, name } of ocrLanguages) if (code !== 'eng') languages[code] = name;
    const on = () => this.plugin.settings.imageText;
    // Hidden settings leave Obsidian's search. Route those searches to the first setup step instead.
    const setup = [t.settingIndexedFolders, t.settingTextAreasOnly, t.settingImageTextLanguage, t.settingIndexHere, t.settingLanguageData];
    return [
      {
        type: 'group', heading: t.settingsIndexing,
        items: [
          {
            name: t.settingImageText, desc: t.settingImageTextDesc, aliases: on() ? ['OCR'] : ['OCR', ...setup],
            control: { type: 'toggle', key: 'imageText' },
          },
          { ...this.foldersSetting(t), visible: on },
          { name: t.settingIndexHere, desc: t.settingIndexHereDesc, control: { type: 'toggle', key: 'indexHere' }, visible: on },
          this.indexSetting(t),
        ],
      },
      {
        type: 'group', heading: t.settingsRecognition, visible: on,
        items: [
          { name: t.settingTextAreasOnly, desc: t.settingTextAreasOnlyDesc, control: { type: 'toggle', key: 'textAreasOnly' } },
          {
            name: t.settingImageTextLanguage, desc: t.settingImageTextLanguageDesc,
            control: { type: 'dropdown', key: 'imageTextLanguage', options: languages },
          },
          this.languageDataSetting(t),
        ],
      },
      // Existing Image text can still be displayed or removed with recognition off.
      {
        type: 'group', heading: t.settingsExistingText,
        items: [
          {
            name: t.settingShowImageTextInReadingView, desc: t.settingShowImageTextInReadingViewDesc,
            control: { type: 'toggle', key: 'showImageTextInReadingView' },
          },
          {
            name: t.settingRemoveImageText, desc: t.settingRemoveImageTextDesc,
            render: (setting) => {
              const { indexing } = this.plugin;
              const { state } = indexing;
              const phase = state && 'phase' in state ? state.phase : undefined;
              const removing = phase === 'removal' || phase === 'removing';
              setting.setName(t.settingRemoveImageText).setDesc(removing ? '' : t.settingRemoveImageTextDesc)
                .addButton((button) => button.setButtonText(t.removeFromAllNotes).setDisabled(!!phase).onClick(() => void indexing.remove()));
              if (removing && state) {
                const text = progressText(t, state);
                const line = setting.descEl.createDiv({ cls: 'editable-screenshots-removal-progress', text });
                if (phase === 'removing') {
                  // Update both rows visually, but announce only one position per second.
                  const live = setting.descEl.createDiv({
                    cls: 'editable-screenshots-announcement', attr: { role: 'status', 'aria-atomic': 'true' }, text,
                  });
                  let announced = Date.now();
                  this.removalProgress = (next) => {
                    line.setText(next);
                    if (Date.now() - announced < 1000) return;
                    live.setText(next);
                    announced = Date.now();
                  };
                  return () => { this.removalProgress = undefined; };
                }
                return;
              }
              const last = indexing.lastRemoval;
              if (last) {
                const result = setting.descEl.createDiv({
                  cls: 'editable-screenshots-removal-result', attr: { role: 'status', 'aria-atomic': 'true' },
                });
                result.createEl('strong', { text: t.lastRemoval + ' · ' });
                result.createSpan({ text: last.message });
                if (last.paths.length) {
                  const details = setting.descEl.createEl('details', { cls: 'editable-screenshots-removal-notes' });
                  details.createEl('summary', { text: t.removalPending + ' · ' + last.paths.length });
                  const list = details.createEl('ul', { cls: 'editable-screenshots-locations' });
                  for (const [index, path] of last.paths.entries()) {
                    showProblemPath(list.createEl('li'), path, t, { role: index ? t.noteWritePending : t.noteWriteUnconfirmed });
                  }
                }
              }
            },
          },
        ],
      },
    ];
  }

  private indexSetting(t: Strings): SettingDefinition {
    const { indexing } = this.plugin;
    return {
      name: t.settingIndexNow, desc: t.settingIndexNowDesc, aliases: [t.indexImages, t.stopIndexing],
      render: (setting) => {
        const { state } = indexing;
        const needed = indexing.setupNeeded();
        setting.setName(t.settingIndexNow);
        // Keep Stop available even if the user switches off recognition or removes a folder mid-run.
        if (state) {
          setting.setDesc('');
          this.progressEl = setting.descEl.createDiv({
            cls: 'editable-screenshots-setting-status', text: progressText(t, state),
            attr: { 'aria-live': 'phase' in state && state.phase === 'removing' ? 'off' : 'polite' },
          });
          const canStop = !('phase' in state);
          const stopping = 'phase' in state && state.phase === 'stopping';
          setting.addButton((button) => button.setButtonText(canStop || stopping ? t.stopIndexing : t.indexImages).setDisabled(!canStop).onClick(() => {
            button.setDisabled(true);
            indexing.stop();
          }));
        } else {
          this.progressEl = null;
          setting.setDesc(needed ?? t.settingIndexNowDesc);
          const result = setting.descEl.createDiv({
            cls: 'editable-screenshots-index-result', attr: { role: 'status', 'aria-atomic': 'true' },
          });
          const outcome = indexing.lastOutcome;
          if (outcome) {
            result.createEl('strong', { text: t.lastIndexRun + ' · ' });
            result.createSpan({ text: outcome.message });
            if (outcome.cleanupFailures?.length) {
              const details = setting.descEl.createEl('details', { cls: 'editable-screenshots-index-files' });
              details.createEl('summary', { text: t.removalPending + ' · ' + outcome.cleanupFailures.length });
              const list = details.createEl('ul', { cls: 'editable-screenshots-locations' });
              for (const path of outcome.cleanupFailures) showProblemPath(list.createEl('li'), path, t, { role: t.noteWriteUnconfirmed });
            }
            if (outcome.paths.length) {
              const details = setting.descEl.createEl('details', { cls: 'editable-screenshots-index-files' });
              details.createEl('summary', { text: t.failedImagePaths });
              const list = details.createEl('ul', { cls: 'editable-screenshots-locations' });
              for (const path of outcome.paths) showProblemPath(list.createEl('li'), path, t, { image: true });
            }
            if (outcome.cleanedNotes?.length) {
              const details = setting.descEl.createEl('details', { cls: 'editable-screenshots-index-files' });
              details.createEl('summary', { text: t.otherNotesCleaned + ' · ' + outcome.cleanedNotes.length });
              const list = details.createEl('ul', { cls: 'editable-screenshots-locations' });
              for (const path of outcome.cleanedNotes) list.createEl('li').createEl('bdi', { text: path });
            }
          }
          setting.addButton((button) => {
            button.setButtonText(t.indexImages).setDisabled(!!needed).onClick(() => void indexing.start());
            if (!needed) button.setCta();
          });
        }
        return () => { this.progressEl = null; };
      },
    };
  }

  private languageDataSetting(t: Strings): SettingDefinition {
    return {
      name: t.settingLanguageData, desc: t.settingLanguageDataDesc,
      render: (setting) => {
        setting.setName(t.settingLanguageData).setDesc(t.settingLanguageDataDesc).setClass('editable-screenshots-language-data');
        const info = setting.settingEl.createDiv({ cls: 'editable-screenshots-language-info' });
        const status = info.createDiv({
          cls: 'editable-screenshots-language-result', attr: { role: 'status', id: 'import-' + crypto.randomUUID() },
        });
        const selection = status.createDiv({ cls: 'editable-screenshots-language-selection' });
        const lastImport = status.createDiv({ cls: 'editable-screenshots-language-import' });
        const files = info.createDiv();
        const button = new ButtonComponent(setting.controlEl);
        button.buttonEl.setAttr('aria-describedby', status.id);
        let checkFailed = false;
        let generation = 0;
        let readiness = '';
        const showResult = () => {
          const result = this.importResult;
          const retry = result && result.kind !== 'ready' && result.kind !== 'cancelled';
          selection.setText(checkFailed ? t.languageCheckFailed : readiness);
          lastImport.setText(this.importing ? t.importingLanguage : checkFailed ? '' : result?.message ?? '');
          button.setButtonText(checkFailed ? t.retryLanguageCheck : retry ? t.retryImport : t.importLanguageData);
          button.buttonEl.setAttr('aria-disabled', String(this.importing));
        };
        const refresh = async () => {
          const current = ++generation;
          try {
            const { selected, ready, missing, engine } = await this.plugin.indexing.languageData();
            if (current !== generation) return;
            checkFailed = false;
            files.empty();
            const names = new Intl.ListFormat(getLanguage());
            const active = names.format(selected);
            const tesseract = missing.length ? t.offlineMissing(active, names.format(missing.map(({ name }) => name))) : t.offlineReady(active);
            readiness = engine === 'windows' ? t.windowsReady(active) : engine === 'windows-first' ? t.windowsFirst + ' ' + tesseract : tesseract;
            if (ready.length) files.createDiv({ cls: 'editable-screenshots-installed', text: t.languageDataReady(names.format(ready)) });
            if (missing.length) {
              files.createDiv({ cls: 'editable-screenshots-language-help', text: t.languageDataMissing });
              for (const { name, filename, url } of missing) {
                const row = files.createDiv({ cls: 'editable-screenshots-language-file' });
                row.createSpan({ text: name });
                row.createEl('a', { text: filename, cls: 'external-link',
                  attr: { href: url, 'aria-label': t.languageDownload(name, filename), target: '_blank', rel: 'noopener noreferrer' } });
              }
            }
          } catch {
            if (current !== generation) return;
            files.empty();
            readiness = '';
            checkFailed = true;
          }
          showResult();
        };
        const refreshCurrent = () => void refresh();
        this.refreshLanguages = refreshCurrent;
        button.onClick(async () => {
          if (this.importing) return;
          if (checkFailed) {
            await refresh();
            return;
          }
          this.importing = true;
          showResult();
          this.importResult = await this.plugin.indexing.importLanguageData();
          this.importing = false;
          // Keep the same button focused. The page may have reopened while the picker was open.
          this.refreshLanguages?.();
        });
        showResult();
        void refresh();
        return () => {
          generation++;
          // Obsidian reuses this row and only clears its own description and controls.
          info.remove();
          if (this.refreshLanguages === refreshCurrent) this.refreshLanguages = undefined;
        };
      },
    };
  }

  private foldersSetting(t: Strings): SettingDefinition {
    const { plugin } = this;
    return {
      name: t.settingIndexedFolders, desc: t.settingIndexedFoldersDesc,
      render: (setting) => {
        const folders = plugin.settings.indexedFolders;
        const save = async (next: string[]) => {
          plugin.settings.indexedFolders = next;
          await plugin.saveSettings();
          this.update();
        };
        setting.setName(t.settingIndexedFolders).setDesc(t.settingIndexedFoldersDesc);
        if (folders.length) {
          const list = setting.descEl.createDiv({ cls: 'editable-screenshots-folders' });
          for (const folder of folders) {
            const name = folder === wholeVault ? t.wholeVault : folder;
            new Setting(list).setName(name)
              .addExtraButton((button) => button.setIcon('x').setTooltip(t.removeFolder(name))
                .onClick(() => save(folders.filter((other) => other !== folder))));
          }
        }
        setting.addButton((button) => {
          if (!folders.length) button.setCta();
          button.setButtonText(t.addFolder).onClick(() => {
            new FolderModal(this.app, t, (folder) => void save(tidyFolders([...folders, folder]))).open();
          });
        });
      },
    };
  }

  // One row per shortcut, so searching for "undo" or "arrow" finds its key.
  private shortcutSettings(t: Strings): SettingDefinitionItem[] {
    const row = (name: string, keys: string[], desc?: string): SettingDefinition => ({
      name, desc,
      render: (setting) => {
        setting.setName(name);
        if (desc) setting.setDesc(desc);
        setting.controlEl.addClass('editable-screenshots-keys');
        for (const [index, key] of keys.entries()) {
          const entry = index ? setting.controlEl.createSpan({ text: t.keyOr + ' ' }) : setting.controlEl;
          entry.createEl('kbd', { text: key });
        }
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
      const defaultKey = t.defaultShortcut(toolKeys(t, tool) ?? t.noShortcut);
      const desc = tool.id === 'text' && !this.plugin.settings.imageText ? defaultKey + ' ' + t.shortcutNeedsRecognition : defaultKey;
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
    rows.push(row(t.shortcutSelect, [t.keyEscape]));
    const remove = deleteKeys.map((key) => key === 'Delete' ? t.keyDelete : t.keyBackspace);
    const alt = altLabel(t);
    return [
      { type: 'group', heading: t.tools, items: rows },
      { type: 'group', heading: t.shortcutImage, items: [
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
        row(t.shortcutResize, [`${alt}+${t.keyArrows}`], t.shortcutStepSize),
        row(t.shortcutPlace, [t.keySpace]),
        row(t.shortcutMenu, menuKeys(t)),
        row(t.shortcutDelete, remove, t.shortcutDeleteFocus),
      ] },
      { type: 'group', heading: t.shortcutFilmstrip, items: [
        row(t.shortcutFrameMove, [`${alt}+${t.keyLeft}`, `${alt}+${t.keyRight}`]),
        row(t.shortcutFrameMenu, menuKeys(t)),
        row(t.shortcutFrameDelete, remove, t.shortcutLastFrame),
      ] },
      { type: 'group', heading: t.shortcutHistory, items: [
        row(t.shortcutUndo, [shortcutLabel(t, undoCode)]),
        row(t.shortcutRedo, redoKeys(t).labels),
        row(t.shortcutSave, [shortcutLabel(t, saveCode), t.keyEnter], t.shortcutEnter),
      ] },
    ];
  }

  private confirm(ask: Confirmation): Promise<boolean> {
    return new Promise((resolve) => new ConfirmModal(this.app, ask, resolve).open());
  }

  private async applyFolder(t: Strings, name: string, onMove: () => void): Promise<string | null> {
    const { plugin } = this;
    const { settings, store } = plugin;
    const current = settings.originalsFolder;
    if (!validFolderName(name) || name === current) return null;
    const conflict = await store.originalsFolderConflict(name);
    if (conflict) return conflict;
    let clear = await store.clearOriginals();
    const seen = new Set<string>();
    let move = false;
    while (clear.locations.length) {
      const refreshed = seen.size > 0;
      const offered = new Map(clear.locations.map(location => [location.folder, location]));
      for (const folder of offered.keys()) seen.add(folder);
      const answer = await new Promise<boolean | null>((resolve) =>
        new MoveOriginalsModal(this.app, t, clear, current, name, refreshed, resolve).open());
      if (answer === null) return null;
      const changed = await store.originalsFolderConflict(name);
      if (changed) return changed;
      // Sync can change the source folders or the disclosed counts while the prompt is open.
      clear = await store.clearOriginals();
      if (clear.locations.length === offered.size && clear.locations.every(({ folder, count, skipped }) => {
        const before = offered.get(folder);
        return before?.count === count && before.skipped === skipped;
      })) {
        move = answer;
        break;
      }
    }
    const folders = clear.locations.map(({ folder }) => folder);
    const previous = settings.previousOriginalsFolders;
    // Save both together before any move. A partial migration or an interrupted session must still be reviewable.
    settings.previousOriginalsFolders = [...new Set([...previous, ...seen])];
    settings.originalsFolder = name;
    try {
      await plugin.saveSettings();
    } catch (error) {
      settings.originalsFolder = current;
      settings.previousOriginalsFolders = previous;
      throw error;
    }
    this.unresolved = [];
    this.lastBurnIn = null;
    this.previews.clear();
    if (move) {
      try {
        onMove();
        const { moved, conflicts, failed, unresolved } = await store.moveOriginalsFolders(current, name, folders);
        this.unresolved = unresolved;
        if (moved) new Notice(t.moveDone(moved));
        if (conflicts) new Notice(t.moveConflicts(conflicts));
        if (failed) new Notice(t.moveFailed);
      } catch {
        this.unresolved = folders;
        new Notice(t.moveFailed);
      }
    } else {
      new Notice(folders.length ? t.folderChangedKept(name, current) : t.folderChanged(name));
    }
    this.update();
    return null;
  }
}

function progressText(t: Strings, state: IndexingState): string {
  if ('phase' in state) {
    switch (state.phase) {
      case 'checking': return t.checkingNotes;
      case 'stopping': return t.stoppingIndex;
      case 'removal': return t.checkingRemoval;
      case 'removing': return t.removingText(state.current, state.total);
    }
  }
  return state.downloading ? t.languageDownloading : t.indexing(Math.min(state.done + 1, state.total), state.total);
}
