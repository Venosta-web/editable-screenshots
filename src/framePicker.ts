import { Modal, Setting, type App } from 'obsidian';
import type { NoteImage, NoteImageGroup } from './editor';
import type { Strings } from './i18n';

type FrameSource = NoteImage[] | 'clipboard';

export class FramePicker extends Modal {
  private opened = false;
  private choice: FrameSource | null = null;

  /** `taken` holds the Fingerprints of the Note images the sequence already has Frames of (ADR 0018). */
  constructor(app: App, private readonly t: Strings, private readonly groups: () => Promise<NoteImageGroup[]>,
    private readonly taken: ReadonlySet<string>, private readonly done: (choice: FrameSource | null) => void) {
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
    const choices: { image: NoteImage; checkbox: HTMLInputElement }[] = [];
    const select = () => choices.filter(({ checkbox }) => checkbox.checked).map(({ image }) => image);
    const actions = new Setting(contentEl).addButton((button) => {
      button.setButtonText(t.fromClipboard).onClick(() => this.finish('clipboard'));
    });
    actions.addButton((button) => {
      button.setButtonText(t.cancel).onClick(() => this.close());
    });
    actions.addButton((button) => {
      button.setButtonText(t.addSelectedFrames).setCta().setDisabled(true).onClick(() => this.finish(select()));
      void this.groups().then((groups) => {
        if (!this.opened) return;
        const count = groups.reduce((sum, { items }) => sum + items.length, 0);
        status.setText(!groups.length ? t.inNoNote : count ? '' : t.noNoteImages(groups.length));
        // With several notes, each one's images sit under its name, and a note without any is left out.
        const titled = groups.length > 1;
        for (const { note, items } of groups) {
          if (!items.length) continue;
          if (titled) list.createDiv({ cls: 'editable-screenshots-frame-picker-note', text: note.basename, attr: { title: note.path } });
          for (const image of items) this.addChoice(list, image, choices, () => { button.setDisabled(!select().length); });
        }
      }).catch((error: unknown) => {
        console.error('Editable Screenshots: note images could not be listed', error);
        if (this.opened) status.setText(t.noteImagesFailed);
      });
    });
  }

  private addChoice(list: HTMLElement, image: NoteImage, choices: { image: NoteImage; checkbox: HTMLInputElement }[],
    changed: () => void): void {
    const { t } = this;
    const { file } = image;
    // Already a Frame: shown, so the list explains itself, but it can't be picked again.
    const added = this.taken.has(image.fingerprint);
    const label = list.createEl('label', { attr: { title: file.path } });
    const checkbox = label.createEl('input', { type: 'checkbox' });
    checkbox.disabled = added;
    label.createEl('img', { attr: { src: this.app.vault.getResourcePath(file), alt: '', loading: 'lazy' } });
    const name = label.createSpan({ text: file.name });
    if (added) {
      label.addClass('is-added');
      name.createDiv({ cls: 'setting-item-description', text: t.alreadyFrame });
      return;
    }
    choices.push({ image, checkbox });
    // Mirrored onto the label as classes, so the stylesheet needs no :has().
    checkbox.addEventListener('change', () => {
      label.toggleClass('is-checked', checkbox.checked);
      changed();
    });
    checkbox.addEventListener('focus', () => label.toggleClass('is-focus-visible', checkbox.matches(':focus-visible')));
    checkbox.addEventListener('blur', () => label.removeClass('is-focus-visible'));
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
