import { Modal, Notice, type App } from 'obsidian';
import { componentsOf, layoutOf, type AnnotationLayout, type AnnotationPreset, type Component, type PresetLibrary } from './annotationPresets';
import type { Strings } from './i18n';

/** Saving changes the vault library. Applying only changes the active Frame in the editor. */
export class PresetModal extends Modal {
  private choice?: AnnotationLayout;

  constructor(app: App, private readonly t: Strings, private readonly library: PresetLibrary,
    private readonly textAreas: boolean, private readonly source: AnnotationLayout | null,
    private readonly done: (layout?: AnnotationLayout) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t, source } = this;
    const presets = this.library.list();
    if (!source && !presets.length) {
      this.close();
      return;
    }
    this.titleEl.setText(source ? t.savePreset : t.applyPreset);
    this.modalEl.addClass('editable-screenshots-preset');
    const field = contentEl.createEl('label', { text: source ? t.presetName : t.vaultPreset });
    const name = source ? field.createEl('input', { type: 'text' }) : null;
    const picker = source ? null : field.createEl('select', { cls: 'dropdown' });
    if (picker) {
      for (const preset of presets) picker.createEl('option', { text: preset.name });
    }
    contentEl.createDiv({ cls: 'editable-screenshots-preset-hint', text: source ? t.presetScope : t.presetPlacement });
    const options = contentEl.createDiv({ cls: 'editable-screenshots-preset-options' });
    const hint = contentEl.createDiv({ cls: 'editable-screenshots-preset-hint', text: t.presetTextDisabled });
    const spotlight = contentEl.createDiv({ cls: 'editable-screenshots-preset-hint', text: t.spotlightWarning });
    const status = contentEl.createDiv({ attr: { role: 'status' } });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-preset-actions' });
    const remove = picker ? actions.createEl('button', { text: t.deletePreset }) : null;
    const buttons = actions.createDiv();
    const cancel = buttons.createEl('button', { text: t.cancel });
    const submit = buttons.createEl('button', { text: source ? t.save : t.apply, cls: 'mod-cta' });
    const checks = new Map<Component, HTMLInputElement>();
    let deleting = false;
    const selected = () => [...checks].filter(([, box]) => box.checked && !box.disabled).map(([type]) => type);
    const current = () => source ?? presets[picker!.selectedIndex]!;
    const validate = () => {
      const key = name?.value.trim().toLowerCase();
      const duplicate = presets.some((preset) => preset.name.toLowerCase() === key);
      hint.toggle(!deleting && !!checks.get('text')?.disabled);
      spotlight.toggle(!deleting && !!checks.get('spotlight')?.checked);
      status.setText(deleting ? t.confirmDeletePreset : duplicate ? t.presetExists : '');
      submit.disabled = !deleting && (!selected().length || key === '' || duplicate);
    };
    const showComponents = () => {
      options.empty();
      checks.clear();
      for (const [type, count] of componentsOf(current().state)) {
        const label = options.createEl('label');
        const box = label.createEl('input', { type: 'checkbox', value: type });
        box.disabled = type === 'text' && !this.textAreas;
        box.checked = !box.disabled;
        label.createSpan({ text: t.outsideKinds[type] });
        if (type !== 'crop' && type !== 'margins') label.createSpan({ text: String(count), cls: 'editable-screenshots-preset-count' });
        checks.set(type, box);
        box.addEventListener('change', validate);
      }
      if (!checks.size) options.createDiv({ text: t.emptyPreset });
      validate();
    };
    const confirmDeletion = (confirm: boolean) => {
      if (!picker || !remove) return;
      deleting = confirm;
      picker.disabled = confirm;
      options.toggle(!confirm);
      remove.toggle(!confirm);
      submit.setText(confirm ? t.deletePreset : t.apply);
      submit.toggleClass('mod-warning', confirm);
      submit.toggleClass('mod-cta', !confirm);
      validate();
      if (confirm) cancel.focus();
      else picker.focus();
    };
    remove?.addEventListener('click', () => confirmDeletion(true));
    cancel.addEventListener('click', () => deleting ? confirmDeletion(false) : this.close());
    picker?.addEventListener('change', showComponents);
    name?.addEventListener('input', validate);
    name?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        submit.click();
      }
    });
    submit.addEventListener('click', () => {
      if (deleting) {
        void this.persist(presets.filter((preset) => preset !== current()));
        return;
      }
      const layout = current();
      const subset = layoutOf(layout.state, layout, selected());
      if (name) void this.persist([...presets, { name: name.value.trim(), ...subset }]);
      else {
        this.choice = subset;
        this.close();
      }
    });
    showComponents();
    (name ?? picker)!.focus();
  }

  private async persist(presets: AnnotationPreset[]): Promise<void> {
    this.contentEl.inert = true;
    try {
      await this.library.save(presets);
    } catch (error) {
      this.contentEl.inert = false;
      console.error('Editable Screenshots: could not save annotation presets', error);
      new Notice(this.t.presetSaveFailed);
      return;
    }
    this.close();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.choice);
  }
}
