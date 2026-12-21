import { Menu, setIcon, setTooltip } from 'obsidian';
import type { AnnotationLayout } from './annotationPresets';
import type { EditorPreferences } from './editorPreferences';
import { ExtractPanel, type ExtractionActions } from './extractPanel';
import type { Strings } from './i18n';
import { InstructionsPanel, type InstructionActions } from './instructionsPanel';
import { StepList, type StepActions } from './stepList';
import { Usage } from './usage';
import type { ScreenshotUsage } from './embeds';
import {
  ariaShortcut, redoKeys, saveCode, shortcutLabel, toolAriaKeys, toolKeys, undoCode, type Tool, type ToolId,
} from './keys';

interface ToolbarActions {
  choose(id: ToolId): void;
  setupTool(id: ToolId, button: HTMLButtonElement): void;
  style(): Menu | null;
  selectAll: () => void;
  margins: () => void;
  stepNumbering: () => void;
  showSteps: () => void;
  instructions: InstructionActions;
  extraction: ExtractionActions;
  steps: StepActions;
  canPasteMarks: () => boolean;
  pasteMarks: () => void;
  reuse: (layout: AnnotationLayout) => void;
  hasPresets: () => boolean;
  openPresets: (mode: 'save' | 'apply') => void;
  duplicate: () => void;
  remove: () => void;
  resetCrop: () => void;
  undo: () => void;
  redo: () => void;
  save: () => void;
  cancel: () => void;
}

function showMenu(button: HTMLButtonElement, menu: Menu) {
  const { left, bottom } = button.getBoundingClientRect();
  menu.showAtPosition({ x: left, y: bottom }, button.ownerDocument);
}

function button(parent: HTMLElement, label: string, icon: string, run: () => void,
  keys?: string | null, ariaKeys?: string | null, text = label) {
  const element = parent.createEl('button', { cls: 'editable-screenshots-button', attr: { type: 'button', 'aria-label': label } });
  if (icon) setIcon(element.createSpan({ cls: 'editable-screenshots-icon', attr: { 'aria-hidden': 'true' } }), icon);
  element.createSpan({ cls: 'editable-screenshots-button-label', text });
  if (icon || keys) setTooltip(element, keys ? `${label} (${keys})` : label, { placement: 'bottom' });
  if (ariaKeys) element.setAttribute('aria-keyshortcuts', ariaKeys);
  element.addEventListener('click', run);
  return element;
}

/** Reusable controls for the modal or a workspace view. The owner handles all changes to the image. */
export class EditorToolbar {
  readonly undo: HTMLButtonElement;
  readonly redo: HTMLButtonElement;
  readonly save: HTMLButtonElement;
  readonly stage: HTMLElement;
  private readonly workspace: HTMLElement;
  usage?: Usage;
  readonly steps: StepList;
  readonly instructions: InstructionsPanel;
  readonly extraction: ExtractPanel;
  private readonly bar: HTMLElement;
  private readonly observer?: ResizeObserver;
  private readonly writing?: HTMLButtonElement;
  private readonly tray: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private readonly labels: HTMLInputElement;
  private readonly recent: HTMLElement;
  private readonly style: HTMLButtonElement;
  private readonly duplicate: HTMLButtonElement;
  private readonly remove: HTMLButtonElement;
  private readonly resetCrop: HTMLButtonElement;
  private readonly pins = new Map<ToolId, HTMLButtonElement>();
  private readonly tools = new Map<ToolId, HTMLButtonElement>();
  private active: ToolId = 'select';
  private styleMode?: 'selection' | 'default' | null;
  private cropping?: boolean;
  private pendingText = false;
  private readonly redactionWarning: HTMLElement;
  private readonly redactionText: HTMLElement;

  constructor(parent: HTMLElement, private readonly t: Strings, private readonly prefs: EditorPreferences,
    private readonly available: Tool[], private readonly actions: ToolbarActions) {
    parent.addClass('editable-screenshots-editor');
    const bar = this.bar = parent.createDiv({ cls: 'editable-screenshots-editor-bar' });
    const group = bar.createDiv({ cls: 'editable-screenshots-tools', attr: { role: 'group', 'aria-label': t.tools } });
    this.tray = group.createDiv({ cls: 'editable-screenshots-pins' });
    for (const tool of available) {
      const element = button(this.tray, tool.label(t), tool.icon, () => actions.choose(tool.id),
        toolKeys(t, tool), toolAriaKeys(tool), tool.buttonText?.(t));
      element.addClass('editable-screenshots-tool');
      actions.setupTool(tool.id, element);
      this.tools.set(tool.id, element);
    }
    const more = button(group, t.moreTools, 'chevron-down', () => this.more(more));
    more.setAttribute('aria-haspopup', 'menu');
    const history = bar.createDiv({ cls: 'editable-screenshots-history' });
    this.undo = button(history, t.undo, 'undo-2', actions.undo, shortcutLabel(t, undoCode), ariaShortcut(undoCode));
    const redo = redoKeys(t);
    this.redo = button(history, t.redo, 'redo-2', actions.redo, redo.labels.join(` ${t.keyOr} `), redo.aria);
    const context = bar.createDiv({ cls: 'editable-screenshots-context' });
    this.style = button(context, t.editStyle, 'palette', () => {
      const menu = actions.style();
      if (menu) showMenu(this.style, menu);
    });
    this.style.setAttribute('aria-haspopup', 'menu');
    this.remove = button(context, t.deleteMark, 'trash-2', actions.remove);
    const duplicate = prefs.duplicateShortcut;
    this.duplicate = button(context, t.duplicateMarks, 'copy-plus', actions.duplicate,
      duplicate && shortcutLabel(t, duplicate), duplicate && ariaShortcut(duplicate));
    this.resetCrop = button(context, t.resetCrop, 'crop', actions.resetCrop);
    const end = bar.createDiv({ cls: 'editable-screenshots-actions' });
    if (actions.instructions.destination) {
      const shortcut = !available.some(tool => tool.code === 'KeyI' && tool.shift);
      const keys = shortcut ? shortcutLabel(t, 'KeyI', true) : null;
      this.writing = button(end, t.instructions, 'file-text', () => this.toggleInstructions(),
        keys, shortcut ? ariaShortcut('KeyI', true) : null);
      this.writing.addClass('es-instructions-toggle');
      if (keys) this.writing.createEl('kbd', { text: keys, attr: { 'aria-hidden': 'true' } });
    }
    this.toggle = button(end, t.toolPanel, 'panel-right', () =>
      this.setPanel(this.steps.open || this.instructions.open || this.active === 'extract' || !prefs.panelOpen));
    this.toggle.addClass('editable-screenshots-panel-toggle');
    button(end, t.cancel, '', actions.cancel);
    this.save = button(end, t.save, '', actions.save, shortcutLabel(t, saveCode), ariaShortcut(saveCode));
    this.save.addClass('mod-cta');

    this.redactionWarning = parent.createDiv({ cls: 'es-redaction-warning', attr: { role: 'status' } });
    setIcon(this.redactionWarning.createSpan({ attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
    this.redactionText = this.redactionWarning.createSpan();
    this.redactionWarning.hide();
    const workspace = this.workspace = parent.createDiv({ cls: 'editable-screenshots-workspace' });
    this.stage = workspace.createDiv({ cls: 'editable-screenshots-stage', attr: { tabindex: '0' } });
    this.steps = new StepList(workspace, t, actions.steps, () => this.closePanel());
    this.instructions = new InstructionsPanel(workspace, t, actions.instructions, () => this.closePanel());
    this.extraction = new ExtractPanel(workspace, t, actions.extraction, actions.instructions, () => this.closePanel());
    this.panel = workspace.createDiv({
      cls: 'editable-screenshots-tool-panel', attr: { role: 'region', 'aria-label': t.toolPanel, tabindex: '-1' },
    });
    this.panel.createEl('strong', { text: t.toolPanel });
    this.recent = this.panel.createDiv({ cls: 'editable-screenshots-recent' });
    this.panel.createEl('strong', { text: t.pinnedTools });
    for (const tool of available) {
      const pin = button(this.panel, tool.label(t), tool.icon, () => this.pin(tool.id));
      pin.addClass('editable-screenshots-pin');
      setIcon(pin.createSpan({ cls: 'editable-screenshots-pin-state', attr: { 'aria-hidden': 'true' } }), 'pin');
      this.pins.set(tool.id, pin);
    }
    const label = this.panel.createEl('label');
    this.labels = label.createEl('input', { type: 'checkbox' });
    label.createSpan({ text: t.toolLabels });
    this.labels.addEventListener('change', () => {
      prefs.setLabels(this.labels.checked);
      this.layout();
    });
    button(this.panel, t.resetToolbar, 'rotate-ccw', () => {
      prefs.resetToolbar();
      this.layout();
    });
    this.panel.createDiv({ cls: 'editable-screenshots-device-hint', text: t.localTools });
    this.layout();
    this.context(null, false, false, false);
    this.setPanel(prefs.panelOpen, false);
    this.refreshRecent();
    if (typeof ResizeObserver !== 'undefined') {
      let width = 0;
      this.observer = new ResizeObserver(() => {
        if (width === bar.clientWidth) return;
        width = bar.clientWidth;
        this.fitLabels();
      });
      this.observer.observe(bar);
    }
  }

  dispose(): void {
    this.observer?.disconnect();
    this.extraction.reset();
  }

  // Measure the actual pins, translations and theme before falling back to icons.
  private fitLabels(): void {
    const { bar, tray, prefs } = this;
    const width = bar.clientWidth;
    if (!width) return;
    bar.addClass('es-fitting');
    bar.removeClass('es-hide-actions');
    const fit = (compact: boolean) => {
      tray.toggleClass('is-compact', compact);
      bar.removeClass('es-hide-keys');
      if (bar.scrollWidth > width) bar.addClass('es-hide-keys');
      return bar.scrollWidth <= width;
    };
    const labelsFit = prefs.labels && fit(false);
    if (!labelsFit && !fit(true)) bar.addClass('es-hide-actions');
    bar.removeClass('es-fitting');
  }

  addUsage(footer: HTMLElement, read: () => ScreenshotUsage): void {
    this.usage = new Usage(footer, this.workspace, this.t, read, expanded => {
      this.writing?.setAttribute('aria-pressed', String(!expanded && this.instructions.open));
      this.toggle.setAttribute('aria-expanded', String(!expanded && this.prefs.panelOpen && !this.instructions.open
        && !this.steps.open && this.active !== 'extract'));
    });
  }

  addComparisonPreview(run: () => void): void {
    const preview = button(this.save.parentElement!, this.t.comparisonPreview, 'eye', run);
    preview.addClass('es-comparison-preview-button');
    this.save.before(preview);
    this.fitLabels();
  }

  showRedactionWarning(message: string): void {
    if (message === this.redactionText.textContent) return;
    this.redactionText.setText(message);
    this.redactionWarning.toggle(!!message);
  }

  setPendingText(pending: boolean): void {
    if (pending === this.pendingText) return;
    this.pendingText = pending;
    const label = pending ? this.t.saveOptions : this.t.save;
    this.save.setText(label);
    this.save.setAttribute('aria-label', label);
    this.save.toggleClass('mod-cta', !pending);
    this.fitLabels();
    setTooltip(this.save, `${label} (${shortcutLabel(this.t, saveCode)})`, { placement: 'bottom' });
  }

  private more(anchor: HTMLButtonElement): void {
    const { actions, t, active } = this;
    const menu = new Menu();
    for (const tool of this.available) {
      menu.addItem((item) => item.setTitle(tool.label(t)).setIcon(tool.icon).setChecked(tool.id === active)
        .onClick(() => actions.choose(tool.id)));
    }
    menu.addSeparator();
    menu.addItem((item) => item.setTitle(t.canvasMargins).setIcon('frame').onClick(actions.margins));
    menu.addItem((item) => item.setTitle(t.stepNumbering).setIcon('list-ordered').onClick(actions.stepNumbering));
    menu.addItem((item) => item.setTitle(t.stepList).setIcon('list').onClick(actions.showSteps));
    menu.addItem((item) => item.setTitle(t.instructions).setIcon('file-text').setChecked(this.instructions.open)
      .onClick(() => this.toggleInstructions()));
    menu.addItem((item) => item.setTitle(t.selectAllMarks).setIcon('square-dashed').onClick(actions.selectAll));
    if (actions.canPasteMarks()) {
      menu.addItem((item) => item.setTitle(t.pasteLastMarks).setIcon('clipboard-paste').onClick(actions.pasteMarks));
    }
    menu.addSeparator();
    const { lastCrop, lastRedactions } = this.prefs;
    if (lastCrop) menu.addItem((item) => item.setTitle(t.reuseCrop).setIcon('crop').onClick(() => actions.reuse(lastCrop)));
    if (lastRedactions) {
      menu.addItem((item) => item.setTitle(t.reuseRedactions).setIcon('eye-off').onClick(() => actions.reuse(lastRedactions)));
    }
    if (actions.hasPresets()) {
      menu.addItem((item) => item.setTitle(t.applyPreset).setIcon('layout-template').onClick(() => actions.openPresets('apply')));
    }
    menu.addItem((item) => item.setTitle(t.savePreset).setIcon('bookmark-plus').onClick(() => actions.openPresets('save')));
    menu.addSeparator();
    const current = this.available.find(({ id }) => id === active);
    if (current) {
      const pinned = this.prefs.pinned.includes(active);
      menu.addItem((item) => item.setTitle(pinned ? t.unpinTool(current.label(t)) : t.pinTool(current.label(t)))
        .setIcon(pinned ? 'pin-off' : 'pin').onClick(() => this.pin(active)));
    }
    menu.addItem((item) => item.setTitle(t.customizeToolbar).setIcon('settings-2').onClick(() => this.setPanel(true)));
    showMenu(anchor, menu);
  }

  private setPanel(open: boolean, focus = true): void {
    this.usage?.close();
    if (this.active === 'extract') this.actions.choose('select');
    this.steps.toggle(false);
    this.hideInstructions();
    this.prefs.setPanel(open);
    this.toggle.setAttribute('aria-expanded', String(open));
    this.panel.toggle(open);
    if (open && focus) {
      this.panel.scrollTop = 0;
      this.panel.focus();
    }
  }

  showSteps(): void {
    this.usage?.close();
    if (this.active === 'extract') this.actions.choose('select');
    this.hideInstructions();
    this.panel.hide();
    this.toggle.setAttribute('aria-expanded', 'false');
    this.steps.toggle(true);
  }

  private hideInstructions(): void {
    this.writing?.setAttribute('aria-pressed', 'false');
    this.instructions.hide();
  }

  toggleInstructions(): void {
    if (this.usage?.close() && this.instructions.open) {
      this.instructions.root.focus();
      return;
    }
    if (this.active === 'extract') this.actions.choose('select');
    if (this.instructions.open) return this.closePanel();
    this.steps.toggle(false);
    this.panel.hide();
    this.toggle.setAttribute('aria-expanded', 'false');
    this.writing?.setAttribute('aria-pressed', 'true');
    void this.instructions.show();
  }

  inPanel(node: Node): boolean {
    return this.panel.contains(node) || this.steps.root.contains(node) || this.instructions.root.contains(node)
      || this.extraction.root.contains(node) || !!this.usage?.contains(node);
  }

  closePanel(): void {
    if (this.active === 'extract') return this.actions.choose('select');
    if (this.steps.open || this.instructions.open) {
      this.setPanel(this.prefs.panelOpen, false);
      this.stage.focus();
      return;
    }
    this.setPanel(false);
    this.toggle.focus();
  }

  private pin(id: ToolId): void {
    this.prefs.togglePin(id);
    this.layout();
  }

  private layout(): void {
    // Keep the original buttons and their style menus when a pin moves.
    this.tray.empty();
    for (const id of this.prefs.pinned) {
      const tool = this.tools.get(id);
      if (tool) this.tray.appendChild(tool);
    }
    for (const tool of this.available) {
      const pin = this.pins.get(tool.id)!;
      const pinned = this.prefs.pinned.includes(tool.id);
      pin.setAttribute('aria-pressed', String(pinned));
      setTooltip(pin, pinned ? this.t.unpinTool(tool.label(this.t)) : this.t.pinTool(tool.label(this.t)));
    }
    this.labels.checked = this.prefs.labels;
    this.fitLabels();
  }

  private refreshRecent(): void {
    this.recent.empty();
    const recent = this.available.filter(({ id }) => this.prefs.recent.includes(id));
    if (!recent.length) return;
    this.recent.createEl('strong', { text: this.t.recentTools });
    for (const id of this.prefs.recent) {
      const tool = recent.find((candidate) => candidate.id === id);
      if (!tool) continue;
      button(this.recent, tool.label(this.t), tool.icon, () => this.actions.choose(id));
    }
  }

  setActive(id: ToolId, remember: boolean): void {
    if (id === 'extract') {
      this.usage?.close();
      this.steps.toggle(false);
      this.hideInstructions();
      this.panel.hide();
      this.toggle.setAttribute('aria-expanded', 'false');
      this.extraction.toggle(true);
    } else if (this.active === 'extract') {
      this.extraction.toggle(false);
      this.panel.toggle(this.prefs.panelOpen);
      this.toggle.setAttribute('aria-expanded', String(this.prefs.panelOpen));
    }
    this.active = id;
    if (remember) {
      this.prefs.remember(id);
      this.refreshRecent();
    }
    for (const [tool, element] of this.tools) element.setAttribute('aria-pressed', String(tool === id));
  }

  context(style: 'selection' | 'default' | null, selected: boolean, cropping: boolean, cropped: boolean): void {
    if (style !== this.styleMode) {
      this.styleMode = style;
      this.style.disabled = !style;
      const label = style === 'default' ? this.t.defaultStyle : this.t.editStyle;
      this.style.setAttribute('aria-label', label);
      setTooltip(this.style, label);
    }
    if (this.cropping !== cropping) {
      this.cropping = cropping;
      this.remove.toggle(!cropping);
      this.duplicate.toggle(!cropping);
      this.resetCrop.toggle(cropping);
      this.fitLabels();
    }
    this.remove.disabled = !selected;
    this.duplicate.disabled = !selected;
    this.resetCrop.disabled = !cropped;
  }
}
