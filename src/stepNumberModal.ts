import { Modal, type App } from 'obsidian';
import { baseName } from './files';
import type { StepSuggestion } from './guide';
import type { Strings } from './i18n';
import { isStartingNumber } from './stepNumbering';

/** A suggestion only fills the field. Apply commits a single number, without a link to the note. */
export class StepNumberModal extends Modal {
  private choice?: number;
  private closed = false;

  constructor(app: App, private readonly t: Strings, private readonly current: number,
    private readonly suggest: (() => Promise<StepSuggestion | null>) | undefined,
    private readonly done: (value?: number) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t } = this;
    this.modalEl.addClass('editable-screenshots-numbering');
    this.titleEl.setText(t.stepNumbering);
    const label = contentEl.createEl('label', { text: t.startingNumber });
    const input = label.createEl('input', {
      type: 'number', value: String(this.current), attr: { min: '1', step: '1', required: '' },
    });
    const error = contentEl.createDiv({ attr: { role: 'alert' } });
    const suggestion = contentEl.createDiv({ cls: 'editable-screenshots-step-suggestion' });
    const message = suggestion.createDiv({ attr: { role: 'status' } });
    contentEl.createDiv({ text: t.numberingHint });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-actions' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const apply = actions.createEl('button', { text: t.apply, cls: 'mod-cta' });
    const validate = () => {
      apply.disabled = !isStartingNumber(input.valueAsNumber);
      error.setText(apply.disabled ? t.invalidStartingNumber : '');
    };
    input.addEventListener('input', validate);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        apply.click();
      }
    });
    apply.addEventListener('click', () => {
      this.choice = input.valueAsNumber;
      this.close();
    });
    input.focus();
    input.select();
    if (!this.suggest) {
      message.setText(t.openEmbedForSteps);
      return;
    }
    message.setText(t.checkingSteps);
    void this.suggest().catch(() => null).then((result) => {
      if (this.closed) return;
      if (!result) {
        message.setText(t.stepsUnavailable);
        return;
      }
      const { previous, number } = result;
      message.setText(previous ? t.previousSteps(baseName(previous), number) : t.firstInSection);
      const use = suggestion.createEl('button', { text: previous ? t.continueSteps : t.restartSteps });
      use.addEventListener('click', () => {
        input.value = String(number);
        validate();
        input.focus();
        input.select();
      });
    });
  }

  override onClose(): void {
    this.closed = true;
    this.contentEl.empty();
    this.done(this.choice);
  }
}
