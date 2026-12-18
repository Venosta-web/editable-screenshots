import { Modal, Setting, setIcon, type App } from 'obsidian';
import { editScopes, type EditScope } from './editScope';
import type { ScreenshotUsage } from './embeds';
import type { Strings } from './i18n';

/** Show locations in the workspace without closing or rebuilding the underlying tool panel. */
export class Usage {
  private readonly button: HTMLButtonElement;
  private readonly warning: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly list: HTMLElement;
  private expanded = false;
  summary = '';

  constructor(footer: HTMLElement, workspace: HTMLElement, private readonly t: Strings, private readonly read: () => ScreenshotUsage,
    private readonly onToggle: (expanded: boolean) => void) {
    this.button = footer.createEl('button', { attr: { type: 'button' } });
    this.warning = footer.createDiv({ cls: 'editable-screenshots-usage-warning', attr: { role: 'status' } });
    this.panel = workspace.createDiv({ cls: 'editable-screenshots-tool-panel editable-screenshots-usage' });
    const header = this.panel.createDiv({ cls: 'editable-screenshots-step-header' });
    this.heading = header.createEl('strong');
    const dismiss = header.createEl('button', { attr: { 'aria-label': t.hideUsage } });
    setIcon(dismiss, 'x');
    dismiss.addEventListener('click', () => this.close(true));
    this.list = this.panel.createDiv({ cls: 'es-usage-list', attr: { tabindex: '0', role: 'region', 'aria-label': t.showUsage } });
    this.button.addEventListener('click', () => {
      if (this.close()) return;
      this.expanded = true;
      this.refresh();
      this.list.scrollTop = 0;
      this.list.focus();
    });
    this.refresh();
  }

  contains(node: Node): boolean {
    return this.panel.contains(node);
  }

  close(focus = false): boolean {
    if (!this.expanded) return false;
    this.expanded = false;
    this.updateToggle();
    this.list.empty();
    if (focus) this.button.focus();
    return true;
  }

  private updateToggle(): void {
    const { t, expanded } = this;
    const label = expanded ? t.hideUsage : t.showUsage;
    this.button.setText(`${label} · ${this.summary}`);
    this.button.setAttribute('aria-expanded', String(expanded));
    this.panel.toggleClass('is-open', expanded);
    this.panel.parentElement?.toggleClass('is-usage-open', expanded);
    this.panel.toggle(expanded);
    this.onToggle(expanded);
  }

  refresh(): void {
    const { t } = this;
    const usage = this.read();
    const { total, notes, selected, ambiguous } = usage;
    this.summary = t.usageCount(total, notes.length);
    this.updateToggle();
    this.warning.setText(ambiguous ? t.usageAmbiguous : '');
    this.warning.toggle(ambiguous);
    if (!this.expanded) return;
    this.heading.setText(this.summary);
    this.list.empty();
    this.list.createEl('p', { text: editScopes(usage).length > 1 ? t.usageChoice : total ? t.usageShared : t.usageEmpty });
    const current = selected && notes.find(group => group.occurrences.includes(selected));
    // Keep the selected occurrence in view even with hundreds of embeds. Leave the index untouched.
    for (const group of current ? [current, ...notes.filter(note => note !== current)] : notes) {
      const { note, occurrences } = group;
      this.list.createEl('strong', { text: `${note} (${occurrences.length})` });
      const items = this.list.createEl('ul');
      const positions = selected && current === group ? [selected, ...occurrences.filter(o => o !== selected)] : occurrences;
      for (const occurrence of positions) {
        const item = items.createEl('li', { text: t.usagePosition(occurrence.line + 1, occurrence.ch + 1) });
        if (occurrence === selected) {
          item.setAttribute('aria-current', 'true');
          item.createSpan({ text: ` · ${t.usageSelected}` });
        }
      }
    }
  }
}

/** One click chooses the scope and saves. Dismissing the prompt keeps the session open. */
export class ScopeModal extends Modal {
  private choice: EditScope | null = null;

  constructor(app: App, private readonly t: Strings, private readonly usage: ScreenshotUsage,
    private readonly redacting: boolean, private readonly done: (scope: EditScope | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t, contentEl, usage } = this;
    const { selected, total, notes } = usage;
    const here = selected && notes.find(({ occurrences }) => occurrences.includes(selected));
    this.titleEl.setText(this.redacting && !here ? t.redactShared : t.scopeTitle);
    if (this.redacting) {
      const warning = contentEl.createDiv({ cls: 'es-redaction-warning' });
      setIcon(warning.createSpan({ attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
      warning.createSpan({ text: here ? t.scopeRedaction : t.redactSharedWarning });
    }
    if (usage.ambiguous) contentEl.createEl('p', { text: t.usageAmbiguous });
    if (here && selected) {
      contentEl.createEl('strong', { text: here.note });
      contentEl.createDiv({ text: t.usagePosition(selected.line + 1, selected.ch + 1) });
      this.option('occurrence', t.scopeOccurrence, t.scopeCopy);
      if (editScopes(usage).includes('note')) this.option('note', t.scopeNote, t.scopeNoteCopy(here.occurrences.length));
    }
    this.option('everywhere', this.redacting ? t.redactEverywhere : t.scopeEverywhere, `${t.scopeShared} ${t.usageCount(total, notes.length)}`);
    new Setting(contentEl).addButton((button) => {
      button.setButtonText(t.cancel).onClick(() => this.close());
      // Repeating the Save shortcut must never choose Everywhere on an ambiguous selection.
      window.setTimeout(() => button.buttonEl.focus(), 0);
    });
  }

  private option(scope: EditScope, label: string, description: string): void {
    new Setting(this.contentEl).setDesc(description).addButton((button) => button.setButtonText(label).onClick(() => {
      this.choice = scope;
      this.close();
    }));
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.choice);
  }
}
