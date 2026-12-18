import type { Caption } from './caption';
import { embedLinksAt, noteSource } from './imageText';

export interface DocumentationTemplate {
  name: string;
  markdown: string;
}

export const templateFields = ['title', 'screenshot', 'instructions', 'expected_result', 'verification', 'recognized_text'] as const;
export type TemplateField = typeof templateFields[number];
export type GuideFields = Partial<Record<TemplateField, string>>;

export function readTemplates(value: unknown): DocumentationTemplate[] {
  const templates: DocumentationTemplate[] = [];
  if (!Array.isArray(value)) return templates;
  const names = new Set<string>();
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== 'object' || !('name' in entry) || !('markdown' in entry)
      || typeof entry.name !== 'string' || typeof entry.markdown !== 'string') continue;
    const name = entry.name.trim();
    if (!name || !entry.markdown.trim() || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    templates.push({ name, markdown: entry.markdown });
  }
  return templates;
}

// Expand only the documented fields, once. Markdown, dollar replacements and braces in a value are literal input.
const placeholder = new RegExp(`{{[ \\t]*(${templateFields.join('|')})[ \\t]*}}`, 'g');

export function expandTemplate(markdown: string, fields: GuideFields): string {
  return markdown.replace(/\r\n?/g, '\n').split(/\n\n/).flatMap((block) => {
    let used = false;
    let filled = false;
    const expanded = block.replace(placeholder, (_, key: TemplateField) => {
      used = true;
      const value = fields[key] ?? '';
      if (value.trim()) filled = true;
      return value;
    });
    // Omit an empty field's paragraph, including its heading. Keep static Markdown and mixed paragraphs.
    return used && !filled ? [] : [expanded];
  }).join('\n\n').replace(/\r\n?/g, '\n').trim();
}

/** Reuse the selected image inside the guide. A layout without it is appended like ordinary instructions. */
export function guideCaption(markdown: string, fields: GuideFields, original: string, prefix: string): Caption {
  const text = expandTemplate(markdown, fields);
  const link = embedLinksAt(original)[0]?.link;
  const image = noteSource(text.split('\n')).embeds.find((entry) => entry.link === link);
  const embed = image && { ...image, customized: image.original !== original };
  return { text, prefix, embed };
}

export function fieldsIn(markdown: string): Set<string> {
  return new Set(Array.from(markdown.matchAll(placeholder), (match) => match[1]!));
}
