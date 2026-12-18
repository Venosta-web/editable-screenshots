import { setIcon, setTooltip } from 'obsidian';
import { captionMarkdown, validCaption, type Caption, type InsertionActions } from './caption';
import type { Strings } from './i18n';
import { defaultInstructionFormat, instructionFormats, instructionMarkdown, isInstructionFormat,
  type InstructionFormat, type InstructionStep, type StepDraft } from './instructions';
import type { Item, StepMark } from './marks';

export interface InstructionActions extends InsertionActions {
  format?: InstructionFormat;
  read(): { steps: InstructionStep[]; current: number; frames: number; selected: Item | null };
  writtenSteps(): StepDraft[];
  draftChanged(): void;
  select(step: StepMark): void;
  template(prefix: string, instructions: string): void;
}

/** The caption belongs to this editor. Step drafts follow the session's markers. */
export class InstructionsPanel {
  readonly root: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly picker: HTMLSelectElement;
  private format: InstructionFormat;
  private readonly heading: HTMLElement;
  private readonly fields: HTMLElement;
  private readonly rows = new Map<StepMark, { number: number; row: HTMLElement; input: HTMLTextAreaElement }>();
  private steps: InstructionStep[] = [];
  private readonly preview: HTMLElement;
  private readonly status: HTMLElement;
  private readonly insert: HTMLButtonElement;
  private readonly template: HTMLButtonElement;
  private prefix?: string;
  private request = 0;
  open = false;

  constructor(parent: HTMLElement, private readonly t: Strings, private readonly actions: InstructionActions, close: () => void) {
    const { destination } = actions;
    this.format = actions.format ?? defaultInstructionFormat;
    this.root = parent.createDiv({
      cls: 'editable-screenshots-tool-panel editable-screenshots-instructions',
      attr: { role: 'region', 'aria-label': t.instructions, tabindex: '-1' },
    });
    const header = this.root.createDiv({ cls: 'editable-screenshots-step-header' });
    header.createEl('strong', { text: t.instructions });
    this.template = header.createEl('button', { text: t.template, cls: 'es-instructions-template',
      attr: { 'aria-label': t.useTemplate, 'aria-haspopup': 'dialog' } });
    setTooltip(this.template, t.useTemplate);
    this.template.addEventListener('click', () => {
      if (this.prefix !== undefined) actions.template(this.prefix, this.markdown());
    });
    const dismiss = header.createEl('button', { attr: { 'aria-label': t.closeInstructions } });
    setIcon(dismiss, 'x');
    dismiss.addEventListener('click', close);
    const body = this.root.createDiv({ cls: 'editable-screenshots-instruction-body' });
    if (destination) {
      const note = body.createDiv({ cls: 'editable-screenshots-caption-note' });
      setIcon(note.createSpan({ attr: { 'aria-hidden': 'true' } }), 'file-text');
      note.createSpan({ text: destination.note });
    }
    const format = body.createEl('label', { text: t.instructionFormat });
    this.picker = format.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.instructionFormat } });
    for (const value of instructionFormats) this.picker.createEl('option', { value, text: t.instructionFormats[value] });
    this.picker.value = this.format;
    this.picker.disabled = !destination;
    this.picker.addEventListener('change', () => {
      if (isInstructionFormat(this.picker.value)) this.setFormat(this.picker.value);
    });
    const label = body.createEl('label', { text: t.caption });
    this.input = label.createEl('textarea', { attr: { rows: '2', 'aria-label': t.caption, placeholder: t.captionPlaceholder } });
    this.input.disabled = !destination;
    this.input.addEventListener('input', () => {
      this.update();
      actions.draftChanged();
    });
    this.heading = body.createEl('strong');
    this.fields = body.createDiv({ cls: 'editable-screenshots-instruction-steps' });
    body.createEl('strong', { text: t.captionPreview });
    this.preview = body.createDiv({ cls: 'editable-screenshots-caption-preview' });
    this.status = body.createDiv({ cls: 'editable-screenshots-step-hint', attr: { role: 'status' } });
    this.insert = this.root.createEl('button', { text: t.insertCaption, cls: 'mod-cta' });
    this.insert.addEventListener('click', () => {
      if (this.prefix !== undefined) actions.save({ prefix: this.prefix, text: this.markdown() });
    });
    this.hide();
  }

  hide(): void {
    this.request++;
    this.open = false;
    this.root.toggleClass('is-open', false);
    this.root.parentElement?.toggleClass('is-instructions-open', false);
    this.root.hide();
  }

  async show(): Promise<void> {
    const { destination } = this.actions;
    const request = ++this.request;
    this.open = true;
    this.root.toggleClass('is-open', true);
    this.root.parentElement?.toggleClass('is-instructions-open', true);
    this.root.toggle(true);
    this.prefix = undefined;
    this.status.setText(destination ? this.t.loading : this.t.captionNeedsNote);
    this.refresh();
    if (!destination) {
      this.root.focus();
      return;
    }
    this.input.focus();
    try {
      const prefix = await destination.prefix();
      if (request !== this.request) return;
      this.prefix = prefix;
      this.update();
    } catch {
      if (request === this.request) this.status.setText(this.t.captionChanged);
    }
  }

  private setFormat(format: InstructionFormat): void {
    this.format = format;
    this.picker.value = format;
    this.rows.clear();
    this.fields.empty();
    this.refresh();
  }

  focusStep(step: StepMark, explicit = false): boolean {
    if (!this.open || !this.actions.destination) return false;
    if (explicit && this.format === 'caption') this.setFormat('numbered');
    const row = this.rows.get(step);
    row?.input.focus();
    return !!row;
  }

  // Keep the textareas and their native undo stacks during movement, styling and selection.
  refresh(): void {
    if (!this.open) return;
    const { steps, current, frames, selected } = this.actions.read();
    this.steps = steps;
    const show = this.format !== 'caption' && !!this.actions.destination;
    this.fields.toggle(show);
    this.heading.toggle(show);
    if (show) {
      const local = steps.filter((entry) => entry.frame === current);
      this.heading.setText(frames > 1 ? this.t.frameLabel(current + 1, frames) : this.t.instructionSteps);
      if (this.rows.size !== local.length || local.some(({ step, number }) => this.rows.get(step)?.number !== number)) {
        this.rows.clear();
        this.fields.empty();
        for (const entry of local) this.addRow(entry);
      }
      if (!local.length) this.fields.setText(this.t.instructionEmpty);
      for (const [step, { row }] of this.rows) {
        row.toggleClass('is-selected', step === selected);
        row.setCssProps({ '--editable-screenshots-fill': step.fill, '--editable-screenshots-ink': step.ink });
      }
    }
    this.update();
  }

  private addRow({ number, step, draft }: InstructionStep): void {
    const { t } = this;
    const table = this.format === 'table';
    const row = this.fields.createDiv({ cls: 'editable-screenshots-instruction-row' });
    row.createSpan({ cls: 'editable-screenshots-step-badge', text: String(number) });
    const field = (key: 'description' | 'value', label: string, placeholder: string) => {
      const box = row.createEl('textarea', { attr: { rows: '1', 'aria-label': label, placeholder } });
      box.value = draft[key];
      box.addEventListener('focus', () => this.actions.select(step));
      box.addEventListener('input', () => {
        draft[key] = box.value;
        this.update();
        this.actions.draftChanged();
      });
      return box;
    };
    const input = field('description', table ? t.stepSetting(number) : t.stepDescription(number),
      table ? t.instructionColumns.setting : t.stepPlaceholder);
    if (table) field('value', t.stepValue(number), t.instructionColumns.value);
    this.rows.set(step, { number, row, input });
  }

  get hasDraft(): boolean {
    return !!this.input.value.trim() || this.actions.writtenSteps().length > 0;
  }

  // The panel may be hidden while marks are reordered, cropped or transferred to a replacement.
  draft(): { note: string; caption?: Caption; label: string; omitted: boolean } | null {
    const { destination } = this.actions;
    if (!destination) return null;
    const written = this.actions.writtenSteps();
    if (!this.input.value.trim() && !written.length) return null;
    const steps = this.actions.read().steps;
    const text = this.markdown(steps);
    const visible = new Set(steps.map(({ draft }) => draft));
    const omitted = written.some(draft => !visible.has(draft) || this.format === 'caption'
      || (this.format !== 'table' && !!draft.value.trim()));
    const caption = this.prefix === undefined ? undefined : { prefix: this.prefix, text };
    const label = text === this.input.value.trim() ? this.t.insertCaption : this.t.insertInstructions;
    return { note: destination.note, label, omitted, caption: caption && validCaption(caption) ? caption : undefined };
  }

  private markdown(steps = this.steps): string {
    return instructionMarkdown(this.input.value, this.format, steps, this.t.instructionColumns).trim();
  }

  private update(): void {
    const text = this.markdown();
    const withSteps = this.format !== 'caption' && this.steps.length > 0;
    const empty = withSteps ? this.t.instructionPreviewEmpty : this.t.captionEmpty;
    const hint = withSteps ? this.t.instructionHint : this.t.captionHint;
    const caption = { text, prefix: this.prefix ?? '' };
    const valid = validCaption(caption);
    this.template.disabled = this.prefix === undefined;
    this.insert.disabled = this.prefix === undefined || !valid;
    const instructions = withSteps && (!text || text !== this.input.value.trim());
    this.insert.setText(instructions ? this.t.insertInstructions : this.t.insertCaption);
    this.preview.setText(text.trim() ? captionMarkdown(caption) : empty);
    this.preview.toggleClass('is-empty', !text.trim());
    if (this.prefix !== undefined) this.status.setText(text.trim() && !valid ? this.t.captionReserved : hint);
  }
}
