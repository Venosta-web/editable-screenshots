// Dialogs and messages for image text recognition.
import { Modal, Notice, Setting, type App, type Plugin } from 'obsidian';
import type { Strings } from '../i18n';
import type { IndexingUi } from './indexingRun';

/** Asks before indexing or removing image text. Resolves true for the confirming button. */
export function confirm(app: App, t: Strings, title: string, body: string, action: string, destructive = false): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, t, title, body, action, destructive, resolve).open());
}

class ConfirmModal extends Modal {
  private answer = false;

  constructor(app: App, private readonly t: Strings, private readonly heading: string, private readonly body: string, private readonly action: string,
    private readonly destructive: boolean, private readonly done: (yes: boolean) => void) {
    super(app);
  }

  override onOpen(): void {
    this.titleEl.setText(this.heading);
    this.contentEl.createEl('p', { text: this.body });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(this.t.cancel).onClick(() => this.close()))
      .addButton((button) => {
        button.setButtonText(this.action).onClick(() => {
          this.answer = true;
          this.close();
        });
        if (this.destructive) button.setDestructive();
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
    confirm: ({ title, body, action, destructive }) => confirm(app, strings(), title, body, action, destructive),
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
