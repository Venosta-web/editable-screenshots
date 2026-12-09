import { App, Modal, Setting } from 'obsidian';
import type { Strings } from './i18n';

interface ColourField {
  label: string;
  value: string;
  change: (value: string) => void;
}

export class MarkColoursModal extends Modal {
  constructor(app: App, private readonly t: Strings, private readonly title: string,
    private readonly fields: ColourField[],
    private readonly preview: (ctx: CanvasRenderingContext2D) => void,
    private readonly apply: () => void) {
    super(app);
  }

  override onOpen(): void {
    const { t, contentEl } = this;
    this.titleEl.setText(this.title);
    const canvas = contentEl.createDiv({ cls: 'editable-screenshots-mark-preview' })
      .createEl('canvas', { attr: { width: '176', height: '176', role: 'img', 'aria-label': this.title } });
    const paint = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      this.preview(ctx);
    };
    for (const { label, value, change } of this.fields) {
      new Setting(contentEl).setName(label).addColorPicker((picker) => picker.setValue(value).onChange((next) => {
        change(next);
        paint();
      }));
    }
    new Setting(contentEl)
      .addButton((button) => button.setButtonText(t.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(t.apply).setCta().onClick(() => {
        this.close();
        this.apply();
      }));
    paint();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
