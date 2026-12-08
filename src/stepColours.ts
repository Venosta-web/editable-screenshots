// The dialog behind "Custom …": two colour pickers for a Step marker and a live preview of it.
import { App, Modal, Setting } from 'obsidian';
import type { Strings } from './i18n';
import { drawStep } from './render';
import { stepRadii, type StepColours, type StepSize } from './stepStyle';

export interface StepPreview {
  size: StepSize;
  label: string;
  font: string;
}

export class StepColoursModal extends Modal {
  private colours: StepColours;
  private answer: StepColours | null = null;
  private canvas!: HTMLCanvasElement;

  constructor(app: App, private readonly t: Strings, colours: StepColours, private readonly preview: StepPreview,
    private readonly done: (colours: StepColours | null) => void) {
    super(app);
    this.colours = { fill: colours.fill, ink: colours.ink };
  }

  override onOpen(): void {
    const { t, contentEl } = this;
    this.titleEl.setText(t.customTitle);
    this.canvas = contentEl.createDiv({ cls: 'editable-screenshots-step-preview' })
      .createEl('canvas', { attr: { width: '176', height: '176', role: 'img', 'aria-label': t.customTitle } });
    new Setting(contentEl).setName(t.customFill).addColorPicker((picker) => picker.setValue(this.colours.fill)
      .onChange((value) => { this.colours.fill = value; this.paint(); }));
    new Setting(contentEl).setName(t.customInk).addColorPicker((picker) => picker.setValue(this.colours.ink)
      .onChange((value) => { this.colours.ink = value; this.paint(); }));
    new Setting(contentEl)
      .addButton((button) => button.setButtonText(t.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(t.apply).setCta().onClick(() => {
        this.answer = this.colours;
        this.close();
      }));
    this.paint();
  }

  // Twice the size it has at the reference width, on a canvas drawn at twice its CSS size for sharp edges.
  private paint(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = this.canvas;
    ctx.clearRect(0, 0, width, height);
    const unit = 4;
    drawStep(ctx, width / 2, height / 2, stepRadii[this.preview.size] * unit, unit, this.preview.label, this.colours, this.preview.font);
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}
