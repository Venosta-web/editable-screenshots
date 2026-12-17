import type { ScreenshotUsage } from './embeds';
import type { Strings } from './i18n';

/** The editor footer keeps the count visible while the list of locations is folded away. */
export class Usage {
  private readonly button: HTMLButtonElement;
  private readonly warning: HTMLElement;
  private readonly list: HTMLElement;
  private expanded = false;

  constructor(footer: HTMLElement, private readonly t: Strings, private readonly read: () => ScreenshotUsage) {
    this.button = footer.createEl('button', { attr: { type: 'button' } });
    this.warning = footer.createDiv({ cls: 'editable-screenshots-usage-warning', attr: { role: 'status' } });
    this.list = footer.createDiv({ cls: 'editable-screenshots-usage', attr: { tabindex: '0' } });
    // Keep keyboard scrolling in the list. Enter and Delete here should never save or change a mark.
    this.list.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation();
    });
    this.button.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.refresh();
    });
    this.refresh();
  }

  refresh(): void {
    const { t, expanded } = this;
    const { total, notes, selected, ambiguous } = this.read();
    const label = expanded ? t.hideUsage : t.showUsage;
    this.button.setText(`${label} · ${t.usageCount(total, notes.length)}`);
    this.button.setAttribute('aria-expanded', String(expanded));
    this.warning.setText(ambiguous ? t.usageAmbiguous : '');
    this.warning.toggle(ambiguous);
    this.list.toggle(expanded);
    this.list.empty();
    if (!expanded) return;
    this.list.createEl('p', { text: total ? t.usageShared : t.usageEmpty });
    for (const { note, occurrences } of notes) {
      this.list.createEl('strong', { text: `${note} (${occurrences.length})` });
      const items = this.list.createEl('ol');
      for (const occurrence of occurrences) {
        const item = items.createEl('li', { text: t.usagePosition(occurrence.line + 1, occurrence.ch + 1) });
        if (occurrence === selected) {
          item.setAttribute('aria-current', 'true');
          item.createEl('strong', { text: ` · ${t.usageSelected}` });
        }
      }
    }
  }
}
