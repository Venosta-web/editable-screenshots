import { setIcon } from 'obsidian';
import type { Strings } from './i18n';
import { altLabel, hasOtherModifier } from './keys';
import { markVisible, type Annotations, type Item, type Rect, type StepMark } from './marks';
import type { StepInsertion } from './stepOrder';

export interface StepActions {
  select(step: StepMark): void;
  move(step: StepMark, target: StepMark): void;
  insert(position: StepInsertion): void;
}

/** The current Frame's step list. Rows refer to the same markers as the canvas. */
export class StepList {
  readonly root: HTMLElement;
  private readonly list: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly controls: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly move: HTMLButtonElement;
  private readonly error: HTMLElement;
  private readonly rows = new Map<StepMark, HTMLButtonElement>();
  private first = 0;
  private selected?: StepMark;
  private dragged?: StepMark;
  private visible = false;

  constructor(parent: HTMLElement, private readonly t: Strings, private readonly actions: StepActions, close: () => void) {
    this.root = parent.createDiv({
      cls: 'editable-screenshots-tool-panel editable-screenshots-steps',
      attr: { role: 'region', 'aria-label': t.stepList, tabindex: '-1' },
    });
    const header = this.root.createDiv({ cls: 'editable-screenshots-step-header' });
    header.createEl('strong', { text: t.stepList });
    const dismiss = header.createEl('button', { attr: { 'aria-label': t.closeStepList } });
    setIcon(dismiss, 'x');
    dismiss.addEventListener('click', close);
    this.hint = this.root.createDiv({ cls: 'editable-screenshots-step-hint' });
    this.list = this.root.createDiv({ cls: 'editable-screenshots-step-rows' });
    this.controls = this.root.createDiv({ cls: 'editable-screenshots-step-controls' });
    const row = this.controls.createDiv();
    const label = row.createEl('label', { text: t.stepDestination });
    this.input = label.createEl('input', { type: 'number', attr: { step: '1', required: '' } });
    this.move = row.createEl('button', { text: t.moveStep });
    this.error = this.controls.createDiv({ cls: 'editable-screenshots-step-error', attr: { role: 'status' } });
    this.input.addEventListener('input', () => this.validate());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing && !hasOtherModifier(event)) {
        event.preventDefault();
        event.stopPropagation();
        this.move.click();
      }
    });
    this.move.addEventListener('click', () => {
      const target = this.target();
      if (this.selected && target) this.moveTo(this.selected, target);
    });
    const insert = this.controls.createDiv();
    for (const side of ['before', 'after'] as const) {
      const button = insert.createEl('button', { text: side === 'before' ? t.insertBefore : t.insertAfter });
      button.addEventListener('click', () => {
        if (this.selected) actions.insert({ anchor: this.selected, side });
      });
    }
    this.toggle(false);
  }

  get open(): boolean { return this.visible; }

  toggle(visible: boolean): void {
    this.visible = visible;
    this.root.toggle(visible);
    if (!visible) {
      this.first = 0;
      this.dragged = undefined;
      this.selected = undefined;
      this.rows.clear();
      this.list.empty();
    }
  }

  focus(editNumber: boolean): void {
    if (editNumber && this.selected) {
      this.input.focus();
      this.input.select();
    } else {
      const row = this.selected && this.rows.get(this.selected);
      (row || this.root).focus();
    }
  }

  update(state: Annotations, crop: Rect, first: number, selection: Item | null): void {
    if (!this.visible) return;
    const steps = state.marks.filter((mark) => mark.type === 'step');
    const selected = selection?.type === 'step' && markVisible(selection, crop, state.margins) ? selection : undefined;
    const previous = [...this.rows.keys()];
    const rebuild = first !== this.first || previous.length !== steps.length ||
      steps.some((step, i) => step !== previous[i] || this.rows.get(step)!.disabled === markVisible(step, crop, state.margins));
    if (rebuild) {
      // Undo and Redo replace marker objects. Keep keyboard focus in the editor when their rows disappear.
      if (this.list.contains(this.root.ownerDocument.activeElement)) this.root.focus({ preventScroll: true });
      this.dragged = undefined;
      this.first = first;
      this.rows.clear();
      this.list.empty();
      this.hint.setText(steps.length ? this.t.stepListHint(altLabel(this.t)) : this.t.emptyStepList);
      for (const [i, step] of steps.entries()) this.addRow(step, first + i, markVisible(step, crop, state.margins));
    }
    for (const [step, button] of this.rows) {
      button.setAttribute('aria-pressed', String(step === selected));
      button.setCssProps({ '--editable-screenshots-fill': step.fill, '--editable-screenshots-ink': step.ink });
    }
    if (rebuild || selected !== this.selected) {
      this.selected = selected;
      this.controls.toggle(!!selected);
      if (selected) {
        this.input.min = String(first);
        this.input.max = String(first + steps.length - 1);
        this.input.value = String(first + steps.indexOf(selected));
        this.validate();
        this.rows.get(selected)?.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  private target(): StepMark | undefined {
    return [...this.rows.keys()][this.input.valueAsNumber - this.first];
  }

  private validate(): void {
    const target = this.target();
    const error = !target ? this.t.stepRange(this.first, this.first + this.rows.size - 1)
      : this.rows.get(target)?.disabled ? this.t.hiddenStepNumber : '';
    this.error.setText(error);
    this.move.disabled = !!error || target === this.selected;
    this.input.setAttribute('aria-invalid', String(!!error));
  }

  private moveTo(step: StepMark, target: StepMark): void {
    this.actions.move(step, target);
    this.rows.get(step)?.focus();
  }

  private addRow(step: StepMark, number: number, visible: boolean): void {
    const { t } = this;
    const button = this.list.createEl('button', {
      cls: 'editable-screenshots-step-row',
      attr: { draggable: String(visible), 'aria-label': visible ? t.stepLabel(number) : t.hiddenStepLabel(number) },
    });
    this.rows.set(step, button);
    setIcon(button.createSpan(), visible ? 'grip-vertical' : 'eye-off');
    button.createSpan({ cls: 'editable-screenshots-step-badge', text: String(number) });
    button.createSpan({ text: visible ? t.stepLabel(number) : t.outsideCrop });
    button.disabled = !visible;
    if (!visible) return;
    button.addEventListener('click', () => this.actions.select(step));
    button.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const steps = [...this.rows.keys()].filter((item) => !this.rows.get(item)!.disabled);
      const target = steps[steps.indexOf(step) + (event.key === 'ArrowUp' ? -1 : 1)];
      if (target) this.moveTo(step, target);
    });
    button.addEventListener('dragstart', (event) => {
      this.dragged = step;
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    button.addEventListener('dragover', (event) => {
      if (!this.dragged || this.dragged === step) return;
      event.preventDefault();
      button.addClass('is-drop-target');
    });
    button.addEventListener('dragleave', () => button.toggleClass('is-drop-target', false));
    button.addEventListener('drop', (event) => {
      const dragged = this.dragged;
      if (!dragged) return;
      event.preventDefault();
      this.dragged = undefined;
      this.moveTo(dragged, step);
    });
    button.addEventListener('dragend', () => { this.dragged = undefined; });
  }
}
