import { Modal, Notice, type App, type TFile } from 'obsidian';
import { stillSelected } from './embeds';
import type { GuideEdit, GuideItem, GuideMove } from './guide';
import type { Strings } from './i18n';
import { ariaShortcut, hasOtherModifier, isMod, modLabel } from './keys';

type Action = 'previous' | 'next' | 'skip' | 'edit' | 'replace' | 'saveNext';

/** Keep the same instructions and navigation visible during an edit. Arrow keys there belong to marks. */
export class GuideControls {
  private readonly buttons = new Map<string, HTMLButtonElement>();

  constructor(parent: HTMLElement, t: Strings, item: GuideItem, mode: 'preview' | 'sequence' | 'editing',
    run: (action: Action) => void) {
    const panel = parent.createDiv({ cls: 'editable-screenshots-guide' });
    const row = panel.createDiv({ cls: 'editable-screenshots-toolbar' });
    const position = row.createDiv({ cls: 'editable-screenshots-guide-position', attr: { role: 'status' } });
    position.createEl('strong', { text: t.guidePosition(item.number, item.total) });
    if (item.heading) position.createSpan({ text: item.heading });
    const add = (action: Action, label: string, key: string, shortcut: string, disabled = false) => {
      const button = row.createEl('button', {
        cls: action === 'saveNext' || action === 'edit' ? 'mod-cta' : '',
        attr: { type: 'button', 'aria-keyshortcuts': shortcut },
      });
      button.createSpan({ text: label });
      button.createEl('kbd', { text: key, attr: { 'aria-hidden': 'true' } });
      button.disabled = disabled;
      button.addEventListener('click', () => run(action));
      this.buttons.set(shortcut, button);
    };
    add('previous', t.guidePrevious, t.keyPageUp, 'PageUp', item.number === 1);
    add('next', t.guideNext, t.keyPageDown, 'PageDown', item.number === item.total);
    add('skip', t.guideSkip, 'S', 'S');
    if (mode === 'editing') {
      add('saveNext', t.guideSaveNext, `${modLabel(t)}+${t.keyEnter}`, ariaShortcut('Enter'));
    } else {
      if (mode !== 'sequence') add('replace', t.guideReplace, 'R', 'R');
      add('edit', t.guideEdit, 'E', 'E');
    }
    if (item.instructions) panel.createDiv({ cls: 'editable-screenshots-guide-instructions', text: item.instructions });
  }

  handle(event: KeyboardEvent): boolean {
    if (event.isComposing || event.defaultPrevented) return false;
    const target = event.target as HTMLElement | null;
    if (target?.isContentEditable || target?.matches('input:not([type="checkbox"]), textarea, select')) return false;
    const key = isMod(event) && !event.altKey && !event.shiftKey && event.key === 'Enter' ? ariaShortcut('Enter')
      : hasOtherModifier(event) ? '' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
    const button = this.buttons.get(key);
    if (!button) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && !button.disabled) button.click();
    return true;
  }
}

interface GuideHost {
  name: string;
  read(): Promise<GuideItem[]>;
  isSequence(path: string): Promise<boolean>;
  edit(file: TFile, review: GuideEdit): void;
  closed(): void;
}

/** Browsing uses only the displayed attachment. Opening the editor can pair Originals, so defer it to Edit or Replace. */
export class GuideReview extends Modal {
  private opened = false;
  private current?: GuideItem;
  private controls?: GuideControls;
  private image?: HTMLImageElement;

  constructor(app: App, private readonly t: Strings, private readonly host: GuideHost) {
    super(app);
  }

  override onOpen(): void {
    this.opened = true;
    this.modalEl.addClass('editable-screenshots-modal');
    this.titleEl.setText(this.t.guideTitle(this.host.name));
    this.contentEl.createDiv({ text: this.t.loading });
    this.modalEl.addEventListener('keydown', (event) => {
      if (!this.contentEl.inert) this.controls?.handle(event);
    });
    void this.show(0);
  }

  private run(action: Action): void {
    if (this.contentEl.inert) return;
    if (action === 'edit' || action === 'replace') void this.show(0, action);
    else void this.show(action === 'previous' ? -1 : 1);
  }

  private async show(move: GuideMove, edit?: 'edit' | 'replace'): Promise<void> {
    if (!this.opened) return;
    const { current, host, t } = this;
    const index = (current?.number ?? 1) - 1 + move;
    this.contentEl.inert = true;
    try {
      // Re-read after local copies, renames or indexing. Even another embed on the same line can have moved.
      const items = await host.read();
      if (!this.opened) return;
      const item = items[index];
      if (!item) {
        if (!items.length) new Notice(t.guideEmpty);
        this.close();
        return;
      }
      const sequence = await host.isSequence(item.path);
      if (!this.opened) return;
      const file = this.app.vault.getFileByPath(item.path);
      if (!file) throw new Error('Missing guide image');
      this.releaseImage();
      this.current = item;
      if (edit && current) {
        const selected = stillSelected(current.target, item.target.identical);
        if (current.path === item.path && selected && selected === item.target.selected && (edit !== 'replace' || !sequence)) {
          host.edit(file, { item, replace: edit === 'replace', done: (direction) => void this.show(direction) });
          return;
        }
        new Notice(t.guideChanged);
      }
      this.contentEl.empty();
      this.controls = new GuideControls(this.contentEl, t, item, sequence ? 'sequence' : 'preview', (action) => this.run(action));
      const stage = this.contentEl.createDiv({ cls: 'editable-screenshots-stage', attr: { tabindex: '0' } });
      this.image = stage.createEl('img', { attr: { src: this.app.vault.getResourcePath(file), alt: t.imageLabel(file.name) } });
      const { line, ch } = item.target.selected;
      this.contentEl.createDiv({ cls: 'editable-screenshots-footer', text: `${item.path} · ${t.usagePosition(line + 1, ch + 1)}` });
      this.contentEl.inert = false;
      stage.focus();
    } catch (error) {
      if (!this.opened) return;
      console.error('Editable Screenshots: could not read the guide', error);
      new Notice(t.guideFailed);
      this.close();
    }
  }

  private releaseImage(): void {
    this.image?.removeAttribute('src');
    this.image = undefined;
  }

  override onClose(): void {
    this.opened = false;
    this.releaseImage();
    this.contentEl.empty();
    this.host.closed();
  }
}
