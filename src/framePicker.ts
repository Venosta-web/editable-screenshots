import { Modal, Setting, type App, type TFile } from 'obsidian';
import type { Strings } from './i18n';

type FrameSource = TFile[] | 'clipboard';

export class FramePicker extends Modal {
  private opened = false;
  private choice: FrameSource | null = null;

  constructor(app: App, private readonly t: Strings, private readonly images: () => Promise<TFile[]>,
    private readonly done: (choice: FrameSource | null) => void) {
    super(app);
  }

  override onOpen(): void {
    this.opened = true;
    const { contentEl, t } = this;
    this.titleEl.setText(t.addFrame);
    const status = contentEl.createDiv({ text: t.loadingNoteImages, attr: { role: 'status' } });
    const list = contentEl.createDiv({
      cls: 'editable-screenshots-frame-picker', attr: { role: 'group', 'aria-label': t.noteImages },
    });
    const choices: { file: TFile; checkbox: HTMLInputElement }[] = [];
    const select = () => choices.filter(({ checkbox }) => checkbox.checked).map(({ file }) => file);
    const actions = new Setting(contentEl).addButton((button) => {
      button.setButtonText(t.fromClipboard).onClick(() => this.finish('clipboard'));
    });
    actions.addButton((button) => {
      button.setButtonText(t.cancel).onClick(() => this.close());
    });
    actions.addButton((button) => {
      button.setButtonText(t.addSelectedFrames).setCta().setDisabled(true).onClick(() => this.finish(select()));
      void this.images().then((files) => {
        if (!this.opened) return;
        status.setText(files.length ? '' : t.noNoteImages);
        for (const file of files) {
          const label = list.createEl('label', { attr: { title: file.path } });
          const checkbox = label.createEl('input', { type: 'checkbox' });
          label.createEl('img', { attr: { src: this.app.vault.getResourcePath(file), alt: '', loading: 'lazy' } });
          label.createSpan({ text: file.name });
          choices.push({ file, checkbox });
          checkbox.addEventListener('change', () => button.setDisabled(!select().length));
        }
      }).catch((error: unknown) => {
        console.error('Editable Screenshots: note images could not be listed', error);
        if (this.opened) status.setText(t.noteImagesFailed);
      });
    });
  }

  private finish(choice: FrameSource): void {
    this.choice = choice;
    this.close();
  }

  override onClose(): void {
    this.opened = false;
    this.contentEl.empty();
    this.done(this.choice);
  }
}
