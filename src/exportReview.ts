import type { PortableExport, ReviewPosition } from './portableExport';
import type { ExportInspection } from './store/store';
import type { ReviewStatus } from './store/details';

export interface ReviewSource {
  inspect(path: string, missingFrames?: readonly number[]): Promise<ExportInspection>;
  /** Manual review status is optional. A file's age says nothing about whether it is outdated. */
  reviewStatus?(path: string): Promise<ReviewStatus>;
}

export interface ReviewItem {
  path: string;
  position: ReviewPosition;
  frames?: readonly number[];
  reviewedOn?: string;
}

export type Finding = 'missing' | 'missingOriginal' | 'reversible' | 'pending' | 'outdated' | 'unchecked';
export type Exclusion = 'attachment' | 'privateFiles' | 'imageText';

export interface ExportReport {
  findings: Record<Finding, ReviewItem[]>;
  exclusions: Record<Exclusion, ReviewItem[]>;
  reviewed: ReviewItem[];
}

/** Work from the exact export snapshot. Never scan the vault, run OCR or pass authored text to the report. */
export async function reviewExport(plan: PortableExport, source: ReviewSource, signal: AbortSignal): Promise<ExportReport> {
  signal.throwIfAborted();
  const { note, locations, placeholders, sections } = plan.review;
  const reviewed: ReviewItem[] = [];
  const placeholder = (path: string): ReviewItem => ({ path, position: placeholders.get(path)! });
  const findings: ExportReport['findings'] = {
    missing: plan.missing.map(placeholder), missingOriginal: [], reversible: [], pending: [], outdated: [], unchecked: [],
  };
  const exclusions: ExportReport['exclusions'] = {
    attachment: plan.excluded.map(placeholder), privateFiles: [], imageText: [],
  };
  for (const { line, pendingPath } of sections) {
    if (pendingPath) findings.pending.push({ path: pendingPath, position: locations.get(pendingPath) ?? { line, ch: 0 } });
    else exclusions.imageText.push({ path: note, position: { line, ch: 0 } });
  }
  // A repeated embed needs only one metadata check. The first occurrence is its return point.
  for (const image of plan.images) {
    signal.throwIfAborted();
    const target = { path: image.source, position: locations.get(image.source)! };
    const missing = image.sequence?.missing;
    if (missing?.length) findings.missingOriginal.push({ ...target, frames: missing });
    let unchecked = false;
    try {
      const info = await source.inspect(image.source, missing);
      unchecked = !!info.unchecked;
      if (info.missing) findings.missing.push(target);
      if (info.missingOriginal) findings.missingOriginal.push(target);
      if (info.reversible) findings.reversible.push({
        ...target, frames: info.reversible === true ? undefined : info.reversible,
      });
      for (const path of info.excluded) exclusions.privateFiles.push({ path, position: target.position });
    } catch {
      // An unreadable record is a finding, never evidence that a screenshot passed the check.
      unchecked = true;
    }
    signal.throwIfAborted();
    try {
      const status = await source.reviewStatus?.(image.source);
      const item = status?.reviewedOn ? { ...target, reviewedOn: status.reviewedOn } : target;
      if (status?.outdated) findings.outdated.push(item);
      else if (status?.reviewedOn) reviewed.push(item);
    } catch {
      unchecked = true;
    }
    if (unchecked) findings.unchecked.push(target);
  }
  signal.throwIfAborted();
  return { findings, exclusions, reviewed };
}
