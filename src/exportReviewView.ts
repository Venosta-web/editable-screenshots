import { setIcon } from 'obsidian';
import type { Exclusion, ExportReport, Finding, ReviewItem } from './exportReview';
import type { Strings } from './i18n';
import type { ReviewPosition } from './portableExport';

/** Source links close the export. No editing action is triggered by inspecting a finding. */
export function reviewPanel(parent: HTMLElement, t: Strings, go: (position?: ReviewPosition) => void,
  command: string, options: string) {
  const header = parent.createDiv({ cls: 'editable-screenshots-export-mode' });
  header.createEl('strong', { text: options });
  const back = header.createEl('button', { cls: 'mod-subtle', text: t.exportReturn });
  parent.createDiv({ cls: 'setting-item-description', text: t.exportResumeHint(command) });
  back.addEventListener('click', () => go());
  const limit = parent.createDiv({ cls: 'editable-screenshots-review-limit' });
  setIcon(limit.createSpan({ attr: { 'aria-hidden': 'true' } }), 'info');
  limit.createSpan({ text: t.exportReviewLimit });
  const status = parent.createDiv({ text: t.exportReviewing, attr: { role: 'status' } });
  const results = parent.createDiv({ cls: 'editable-screenshots-review-results' });
  back.focus({ preventScroll: true });
  return {
    show(report: ExportReport) {
      status.empty();
      showReport(results, report, t, go);
    },
    failed() { status.setText(t.exportReviewFailed); },
  };
}

function showReport(parent: HTMLElement, report: ExportReport, t: Strings, go: (position: ReviewPosition) => void): void {
  const { findings, exclusions } = report;
  const group = (title: string, items: ReviewItem[], help?: string) => {
    if (!items.length) return;
    const details = parent.createEl('details');
    details.open = !!help;
    details.createEl('summary', { text: `${title} (${items.length})` });
    if (help) details.createDiv({ cls: 'setting-item-description', text: help });
    for (const { path, position, frames, reviewedOn } of items) {
      const row = details.createDiv({ cls: 'editable-screenshots-review-item' });
      const label = row.createDiv({ text: path });
      if (reviewedOn) label.createDiv({ cls: 'setting-item-description', text: t.reviewedOn(reviewedOn) });
      if (frames?.length) label.createDiv({ cls: 'setting-item-description', text: t.exportFrames(frames) });
      const line = position.line + 1;
      const button = row.createEl('button', {
        cls: 'mod-subtle', text: t.exportLine(line), attr: { 'aria-label': t.exportGoTo(path, line) },
      });
      setIcon(button.createSpan({ attr: { 'aria-hidden': 'true' } }), 'arrow-up-right');
      button.addEventListener('click', () => go(position));
    }
  };
  if (!Object.values(findings).some(items => items.length)) {
    parent.createEl('strong', { text: t.exportNoFindings });
    parent.createDiv({ cls: 'setting-item-description', text: t.exportChecked });
  }
  for (const key of Object.keys(findings) as Finding[]) {
    group(t.exportFindings[key], findings[key], t.exportFindingHelp[key]);
  }
  group(t.reviewDates, report.reviewed);
  if (Object.values(exclusions).some(items => items.length)) {
    parent.createEl('h4', { text: t.exportOmitted });
    for (const key of Object.keys(exclusions) as Exclusion[]) group(t.exportExclusions[key], exclusions[key]);
  }
}
