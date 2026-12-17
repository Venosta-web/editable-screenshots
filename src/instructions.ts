import type { StepMark } from './marks';

export const instructionFormats = ['numbered', 'checklist', 'table', 'caption'] as const;
export type InstructionFormat = typeof instructionFormats[number];
export const defaultInstructionFormat: InstructionFormat = 'numbered';

export function isInstructionFormat(value: unknown): value is InstructionFormat {
  return instructionFormats.some((format) => format === value);
}

/** Written for this occurrence of the Screenshot. Never part of the image, presets or clipboard. */
export interface StepDraft {
  description: string;
  value: string;
}

export interface InstructionStep {
  step: StepMark;
  frame: number;
  number: number;
  draft: StepDraft;
}

// Consume escaped backslashes and pipes in pairs. Escape any remaining pipe, even inside inline code.
function cell(text: string): string {
  return text.trim().replace(/\r\n?|\n/g, '<br>').replace(/\\[\\|]|\|/g, (match) => match === '|' ? '\\|' : match);
}

/** Explicit numbers match the rendered markers even across hidden or undescribed steps (ADR 22). */
export function instructionMarkdown(caption: string, format: InstructionFormat, steps: readonly InstructionStep[],
  columns: { step: string; setting: string; value: string }): string {
  if (format === 'caption') return caption;
  const rows: string[] = [];
  for (const { number, draft } of steps) {
    const text = draft.description.trim();
    if (format === 'table') {
      if (text || draft.value.trim()) rows.push(`| ${number} | ${cell(text)} | ${cell(draft.value)} |`);
    } else if (text) {
      const bullet = format === 'checklist' ? '- [ ]' : '-';
      rows.push(`${bullet} **${number}.** ${text.replace(/\r\n?|\n/g, '\n  ')}`);
    }
  }
  if (!rows.length) return caption;
  if (format === 'table') {
    rows.unshift(`| ${columns.step} | ${columns.setting} | ${columns.value} |`, '| --- | --- | --- |');
  }
  return [caption.trim(), rows.join('\n')].filter(Boolean).join('\n\n');
}
