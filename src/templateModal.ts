import { Modal, Notice, type App } from 'obsidian';
import { captionMarkdown, validCaption, type Caption } from './caption';
import { fieldsIn, guideCaption, templateFields, type DocumentationTemplate, type GuideFields } from './documentationTemplates';
import type { Strings } from './i18n';

function templatePicker(parent: HTMLElement, t: Strings, saved: readonly DocumentationTemplate[]) {
  const label = parent.createEl('label', { text: t.template });
  const picker = label.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.template } });
  for (const [title, templates] of [[t.exampleTemplates, t.templateExamples], [t.vaultTemplates, saved]] as const) {
    if (!templates.length) continue;
    const group = picker.createEl('optgroup', { attr: { label: title } });
    for (const { name } of templates) group.createEl('option', { text: name });
  }
  const current = () => saved[picker.selectedIndex - t.templateExamples.length];
  const layout = () => (current() ?? t.templateExamples[picker.selectedIndex]!).markdown;
  return { picker, current, layout };
}

interface GuideSource {
  note: string;
  prefix: string;
  screenshot: string;
  title: string;
  instructions: string;
  recognizedText?: () => Promise<string>;
  editing?: boolean;
  /** False keeps the draft open after a cancelled edit scope or a failed screenshot save. */
  insert(caption: Caption, instructions: string): Promise<boolean>;
}

/** All six values are private to this preview. Nothing is bound to the note after insertion. */
export class DocumentationModal extends Modal {
  private closed = false;

  constructor(app: App, private readonly t: Strings, private readonly templates: readonly DocumentationTemplate[],
    private readonly source: GuideSource, private readonly done: () => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, source, t } = this;
    this.modalEl.addClass('editable-screenshots-template', 'editable-screenshots-documentation');
    this.titleEl.setText(t.useTemplate);
    const columns = contentEl.createDiv({ cls: 'editable-screenshots-template-columns' });
    const form = columns.createDiv();
    const { picker, layout } = templatePicker(form, t, this.templates);
    const fields: GuideFields = { title: source.title, screenshot: source.screenshot, instructions: source.instructions };
    const labels = new Map<string, HTMLElement>();
    const output = columns.createDiv({ cls: 'editable-screenshots-template-output' });
    output.createEl('strong', { text: t.captionPreview });
    output.createDiv({ cls: 'editable-screenshots-caption-note', text: source.note });
    const preview = output.createDiv({ cls: 'editable-screenshots-caption-preview', attr: { tabindex: '0' } });
    const hint = output.createDiv({ cls: 'editable-screenshots-step-hint', attr: { role: 'status' } });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-actions' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const submit = actions.createEl('button', { text: source.editing ? t.saveAndInsertGuide : t.insertGuide, cls: 'mod-cta' });
    let caption: Caption;
    let reading = false;
    const update = () => {
      caption = guideCaption(layout(), fields, source.screenshot, source.prefix);
      const empty = !caption.text || caption.text === source.screenshot;
      submit.disabled = reading || empty || !validCaption(caption);
      preview.setText(caption.text ? captionMarkdown(caption) : t.templateEmpty);
      hint.setText(reading ? t.loading : empty ? t.templateEmpty : submit.disabled ? t.captionReserved
        : caption.embed ? t.templateHint : t.templateBelow);
    };
    for (const key of templateFields) {
      const row = form.createDiv();
      labels.set(key, row);
      const label = row.createEl('label', { text: t.templateFields[key] });
      const rows = key === 'instructions' ? '4' : key === 'title' || key === 'screenshot' ? '1' : '2';
      const box = label.createEl('textarea', { attr: { rows, 'aria-label': t.templateFields[key] } });
      box.value = fields[key] ?? '';
      const read = key === 'recognized_text' && source.recognizedText;
      const use = read && row.createEl('button', { text: t.useRecognizedText });
      box.addEventListener('input', () => {
        fields[key] = box.value;
        if (use) use.disabled = reading || !!box.value;
        update();
      });
      if (read && use) use.addEventListener('click', () => {
        reading = use.disabled = true;
        update();
        void read().catch(() => '').then((value) => {
          if (this.closed) return;
          reading = false;
          if (!box.value) {
            if (!value) new Notice(t.noRecognizedText);
            else box.value = fields.recognized_text = value;
          }
          use.disabled = !!box.value;
          update();
        });
      });
    }
    const showFields = () => {
      const used = fieldsIn(layout());
      for (const [key, row] of labels) row.toggle(used.has(key));
      update();
    };
    picker.addEventListener('change', showFields);
    submit.addEventListener('click', () => {
      if (submit.disabled || this.closed) return;
      submit.disabled = true;
      contentEl.inert = true;
      const instructions = fieldsIn(layout()).has('instructions') ? fields.instructions ?? '' : '';
      void source.insert(caption, instructions).catch(() => {
        new Notice(t.captionChanged);
        return false;
      }).then((inserted) => {
        if (this.closed) return;
        if (inserted) return this.close();
        contentEl.inert = false;
        update();
      });
    });
    showFields();
    picker.focus();
  }

  override onClose(): void {
    this.closed = true;
    this.contentEl.empty();
    this.done();
  }
}

/** Only the settings dialog can persist the layout. It never receives an author's field values. */
export class TemplateSettingsModal extends Modal {
  constructor(app: App, private readonly t: Strings, private readonly templates: readonly DocumentationTemplate[],
    private readonly save: (templates: DocumentationTemplate[]) => Promise<void>) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t, templates } = this;
    this.modalEl.addClass('editable-screenshots-template');
    this.titleEl.setText(t.templates);
    const { picker, current, layout } = templatePicker(contentEl, t, templates);
    const body = contentEl.createDiv();
    const name = body.createEl('label', { text: t.templateName }).createEl('input', { type: 'text' });
    const markdown = body.createEl('label', { text: t.templateLayout }).createEl('textarea', { attr: { rows: '12' } });
    body.createDiv({ cls: 'editable-screenshots-step-hint', text: t.templateHelp });
    body.createEl('code', { text: templateFields.map((key) => `{{${key}}}`).join(' ') });
    const status = contentEl.createDiv({ attr: { role: 'status' } });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-actions' });
    const remove = actions.createEl('button', { text: t.deleteTemplate });
    const cancel = actions.createEl('button', { text: t.cancel });
    const submit = actions.createEl('button', { text: t.saveTemplate, cls: 'mod-cta' });
    let deleting = false;
    const validate = () => {
      const key = name.value.trim().toLowerCase();
      const duplicate = templates.some((entry) => entry !== current() && entry.name.toLowerCase() === key);
      status.setText(deleting ? t.confirmDeleteTemplate : duplicate ? t.templateExists : '');
      submit.disabled = !deleting && (!key || !markdown.value.trim() || duplicate);
    };
    const select = () => {
      name.value = current()?.name ?? '';
      markdown.value = layout();
      remove.toggle(!!current());
      validate();
    };
    const confirmDeletion = (confirm: boolean) => {
      deleting = picker.disabled = confirm;
      body.toggle(!confirm);
      remove.toggle(!confirm);
      submit.setText(confirm ? t.deleteTemplate : t.saveTemplate);
      submit.toggleClass('mod-warning', confirm);
      submit.toggleClass('mod-cta', !confirm);
      validate();
      cancel.focus();
    };
    name.addEventListener('input', validate);
    markdown.addEventListener('input', validate);
    picker.addEventListener('change', select);
    remove.addEventListener('click', () => confirmDeletion(true));
    cancel.addEventListener('click', () => deleting ? confirmDeletion(false) : this.close());
    submit.addEventListener('click', () => {
      if (submit.disabled) return;
      const next = [...templates];
      const entry = { name: name.value.trim(), markdown: markdown.value };
      const index = picker.selectedIndex - t.templateExamples.length;
      if (index < 0) next.push(entry);
      else if (deleting) next.splice(index, 1);
      else next[index] = entry;
      contentEl.inert = true;
      void this.save(next).then(() => this.close()).catch(() => {
        contentEl.inert = false;
        new Notice(t.templateSaveFailed);
      });
    });
    select();
    picker.focus();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
