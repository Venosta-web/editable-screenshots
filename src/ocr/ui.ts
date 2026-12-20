// Dialogs and messages for image text recognition.
import { Modal, Notice, Setting, type App, type Plugin } from 'obsidian';
import type { Strings } from '../i18n';
import type { IndexingUi, NoteList } from './indexingRun';

/** Asks before indexing or removing image text. Resolves true for the confirming button. */
export function confirm(app: App, t: Strings, title: string, body: string, action: string, destructive = false, lists?: NoteList[]): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, t, title, body, action, destructive, resolve, lists).open());
}

class ConfirmModal extends Modal {
  private answer = false;

  constructor(app: App, private readonly t: Strings, private readonly heading: string, private readonly body: string, private readonly action: string,
    private readonly destructive: boolean, private readonly done: (yes: boolean) => void, private readonly lists?: NoteList[]) {
    super(app);
  }

  override onOpen(): void {
    this.titleEl.setText(this.heading);
    this.contentEl.createEl('p', { text: this.body });
    const showPaths = (parent: HTMLElement, paths: readonly string[]) => {
      const list = parent.createEl('ul', { cls: 'editable-screenshots-locations' });
      for (const path of paths) list.createEl('li').createEl('bdi', { text: path });
    };
    if ((this.lists?.length ?? 0) > 1) this.contentEl.addClass('editable-screenshots-multiple-lists');
    for (const { label, paths, expanded, previewCount } of this.lists ?? []) {
      const details = this.contentEl.createEl('details', { cls: 'editable-screenshots-removal-notes' });
      details.open = !!expanded;
      const heading = details.createEl('summary', { text: label + ' · ' + paths.length });
      if (previewCount) heading.addClass('editable-screenshots-removal-added');
      showPaths(details, previewCount && paths.length > previewCount ? paths.slice(0, previewCount) : paths);
      if (previewCount && paths.length > previewCount) {
        details.addClass('has-more');
        const more = details.createEl('details', { cls: 'editable-screenshots-removal-more' });
        more.createEl('summary', { text: this.t.moreAddedNotes(paths.length - previewCount) });
        showPaths(more, paths.slice(previewCount));
      }
    }
    new Setting(this.contentEl)
      .addButton((button) => {
        button.setButtonText(this.t.cancel).onClick(() => this.close());
        if (this.lists) button.buttonEl.win.requestAnimationFrame(() => {
          if (button.buttonEl.isConnected) button.buttonEl.focus({ preventScroll: true });
        });
      })
      .addButton((button) => {
        button.setButtonText(this.action).onClick(() => {
          this.answer = true;
          this.close();
        });
        if (this.destructive) button.setDestructive().setClass('editable-screenshots-confirm-removal');
        else button.setCta();
      });
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}

/** Lets the user pick a file. Resolves with its bytes, or null when nothing was picked. */
export function pickFile(accept: string): Promise<ArrayBuffer | null> {
  return new Promise((resolve) => {
    const input = activeDocument.createEl('input', { type: 'file', attr: { accept } });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) resolve(null);
      else file.arrayBuffer().then(resolve, () => resolve(null));
    }, { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

/** The Indexing run's UI over Obsidian: its notices, a confirm dialog, the plugin's status bar and local storage. */
export function obsidianIndexingUi(plugin: Plugin, strings: () => Strings): IndexingUi {
  const { app } = plugin;
  return {
    confirm: ({ title, body, action, destructive, lists }) => confirm(app, strings(), title, body, action, destructive, lists),
    notice: (text, sticky = false) => new Notice(text, sticky ? 0 : undefined),
    status: () => {
      const item = plugin.addStatusBarItem();
      return { set: (text) => item.setText(text), remove: () => item.remove() };
    },
    pickFile,
    local: {
      get: (key) => {
        const value: unknown = app.loadLocalStorage(key);
        return typeof value === 'string' ? value : null;
      },
      set: (key, value) => app.saveLocalStorage(key, value),
    },
  };
}
