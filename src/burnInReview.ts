import { ButtonComponent, DropdownComponent, setIcon } from 'obsidian';
import { baseName, isScreenshotPath, isVaultFolderPath, parentPath } from './files';
import type { Strings } from './i18n';
import { altLabel, shortcutLabel } from './keys';
import { canDeferPreview, previewOpened, unopenedAfter, type PreviewDeferral, type PreviewItem, type PreviewOutcome } from './pixelationPreview';
import { addAffectedFind, addReviewSearch, isSummaryShortcut, screenshotSearchPaths, type ReviewFile, type ReviewNavigation } from './reviewSearch';
import type { BurnInDetails, FrameLabel } from './store/burnInDetails';
import { screenshotForOriginal } from './store/layout';
import type { FileIssue } from './store/originals';
import type { BurnInResult, BurnInReview, ClearOriginals, ReviewFolder } from './store/store';

/** Update the visual counter on every step. Limit live announcements during fast batches. */
export function batchMeter(container: HTMLElement, t: Strings) {
  const row = container.createDiv({ cls: 'editable-screenshots-batch-progress' });
  const meter = row.createEl('progress');
  const label = row.createSpan({ attr: { 'aria-hidden': 'true' } });
  const spoken = row.createSpan({ cls: 'editable-screenshots-announcement', attr: { role: 'status', 'aria-atomic': 'true' } });
  let announced = 0;
  row.hide();
  return {
    hide: () => row.hide(),
    show: (writing: boolean, done: number, total: number) => {
      const phase = writing ? t.burning : t.preparingReview;
      const text = writing ? t.burnProgress(done, total) : t.checkingProgress(done, total);
      meter.setAttr('aria-label', phase);
      meter.max = total;
      meter.value = done;
      meter.setAttr('aria-valuetext', text);
      // Obsidian replaces the action's label with a spinner during asynchronous work.
      label.setText(writing ? phase + ' · ' + text : text);
      row.show();
      const now = Date.now();
      if (!done || done === total || now - announced >= 1000) {
        spoken.setText(phase + ' ' + text);
        announced = now;
      }
    },
  };
}

function disclosure(details: HTMLDetailsElement): HTMLElement {
  const summary = details.createEl('summary');
  setIcon(summary.createSpan({ cls: 'editable-screenshots-review-icon', attr: { 'aria-hidden': 'true' } }), 'chevron-right');
  return summary;
}

// Match by vault path, even if the frame has moved in the sequence. A replacement record can affect several Originals.
export function changedSinceReview(result: Pick<BurnInResult, 'paths' | 'issues' | 'changedEdits'> | null): Map<string, string> {
  const changed = new Map<string, string>();
  if (!result) return changed;
  for (const path of result.paths.failed) {
    const issue = result.issues.get(path);
    if (issue?.reason === 'changed') changed.set(path, issue.file ?? path);
  }
  for (const [record, images] of result.changedEdits) {
    for (const path of images) changed.set(path, record);
  }
  return changed;
}

// A rescan discards the old report. Only paths can carry over, never approvals, frame numbers or marks.
export function rescannedPreviews(
  paths: Iterable<string>, scan: Pick<ClearOriginals, 'pendingPaths' | 'frames'>, currentFolder: string, failed?: string,
): Set<string> {
  const pending = new Set(scan.pendingPaths);
  const eligible = new Set<string>();
  // Keep the failed frame first and the other affected frames of its sequence immediately below it.
  const hints = new Set(paths);
  const priority = failed ? [failed] : [];
  if (failed && scan.frames.has(failed)) {
    for (const path of scan.pendingPaths) {
      if (hints.has(path) && parentPath(path) === parentPath(failed)) priority.push(path);
    }
  }
  for (const path of [...priority, ...hints]) {
    if (!pending.has(path)) continue;
    const folder = scan.frames.has(path) ? parentPath(parentPath(path)) : parentPath(path);
    if (baseName(folder) === currentFolder) eligible.add(path);
  }
  return eligible;
}

// A folder or sequence might also contain new files. Match only exact pending paths.
export function returningOriginals(excluded: ReadonlySet<string>, scan: Pick<ClearOriginals, 'pendingPaths'>) {
  return new Set(scan.pendingPaths.filter((path) => excluded.has(path)));
}

// Only files present in this confirmation count. A rescan may also find new or unreadable files.
export function includedAfterRescan(
  folders: readonly ReviewFolder[], returning: ReadonlySet<string>, kind: 'current' | 'previous' = 'previous',
): number {
  if (!returning.size) return 0;
  let count = 0;
  for (const { previous, folder, screenshots } of folders) {
    if (previous !== (kind === 'previous')) continue;
    for (const shot of screenshots) {
      if (!shot.frames.length && returning.has(folder + '/' + shot.name)) count++;
      for (const { file } of shot.frames) if (returning.has(folder + '/' + file)) count++;
    }
  }
  return count;
}

// A folder toggle affects every Original in it. Never apply an old selection to
// a new neighbour, a partial match or a folder that is now current.
export function repeatableFolders(folders: readonly ReviewFolder[], excluded: ReadonlySet<string>): string[] {
  if (!excluded.size) return [];
  const matches: string[] = [];
  let matched = 0;
  for (const folder of folders) {
    const count = includedAfterRescan([folder], excluded);
    if (!count) continue;
    if (count !== folder.count) return [];
    matches.push(folder.folder);
    matched += count;
  }
  return matched === excluded.size ? matches : [];
}

type Reveal = (path: string) => void | Promise<void>;
type PreviewReturn = (outcome: PreviewOutcome) => void;
type Preview = (path: string, label: string, returned: PreviewReturn, following?: readonly PreviewItem[], full?: boolean) => void;
type PreviewAction = {
  path: string; action: string; retry: string; label: string; screenshot: string; position: string; open: (returned: PreviewReturn) => void;
};
type FileCheck = PreviewAction | { instruction: string };
type CheckFile = (path: string) => FileCheck | undefined;

type Check = 'image' | 'frames' | 'previous';

// Approval covers individual Originals. Deferral covers a whole edit, even if
// only one of its frames failed. Use the reviewed paths, never a displayed name.
export function previewExceptions(folders: readonly ReviewFolder[], failures: ReadonlySet<string>) {
  const failed: string[] = [];
  const shots = new Map<string, { original: string; count: number }>();
  const consent: { path: string; frame?: number; previous: boolean }[] = [];
  const linked: { path: string; frame: number; sequence: string }[] = [];
  let total = 0;
  let previous = 0;
  let frames = 0;
  let stills = 0;
  for (const { folder, previous: unavailable, count, screenshots } of folders) {
    total += count;
    if (unavailable) previous += count;
    else if (!failures.size) continue;
    for (const shot of screenshots) {
      const files = shot.frames.length
        ? shot.frames.map(({ file, number }) => ({ path: folder + '/' + file, frame: number }))
        : [{ path: folder + '/' + shot.name, frame: undefined }];
      if (!unavailable) {
        const first = files.find(({ path }) => failures.has(path));
        if (!first) continue;
        shots.set(first.path, { original: folder + '/' + shot.name, count: files.length });
        if (shot.frames.length) frames += files.length;
        else stills++;
      }
      for (const { path, frame } of files) {
        if (!unavailable && !failures.has(path) && frame !== undefined) {
          linked.push({ path, frame, sequence: shot.name });
          continue;
        }
        if (!unavailable) failed.push(path);
        consent.push({ path, frame, previous: unavailable });
      }
    }
  }
  const deferCount = previous + frames + stills;
  // A single failed screenshot or sequence already has a named Defer action beside Retry.
  return { failed, shots, consent, linked, previous, frames, stills, bulk: previous > 0 || shots.size > 1,
    count: previous + failed.length, deferCount, remaining: total - deferCount };
}

export function deferralForecast(pending: ReturnType<typeof previewExceptions>, t: Strings): string {
  if (!pending.count) return '';
  const outcome = pending.bulk
    ? t.deferredContents(pending.stills, pending.frames, pending.previous)
    : t.deferTogether(pending.deferCount, pending.remaining);
  const first = pending.linked[0];
  if (!first) return outcome;
  return outcome + ' ' + t.linkedDeferral(first.frame, first.sequence, pending.linked.length - 1);
}

function showExceptionFiles(list: HTMLElement, pending: ReturnType<typeof previewExceptions>, t: Strings): ReviewFile[] {
  list.empty();
  const entries: ReviewFile[] = [];
  list.createEl('strong', { text: t.consentFiles(pending.count) });
  const names = list.createEl('ul');
  for (const { path, frame, previous } of pending.consent) {
    const row = names.createEl('li');
    entries.push({ row, path });
    row.createEl('bdi', { text: path });
    row.createSpan({ text: [frame && t.reviewFrame(frame), previous ? t.previousFolder : t.previewState.failed].filter(Boolean).join(' · ') });
  }
  if (pending.linked.length) {
    list.createEl('strong', { text: t.linkedFrames });
    const extra = list.createEl('ul');
    for (const { path, frame } of pending.linked) {
      const row = extra.createEl('li');
      entries.push({ row, path });
      row.createEl('bdi', { text: path });
      row.createSpan({ text: t.reviewFrame(frame) });
    }
  }
  return entries;
}

// Each inventory rebuild gets a new, unchecked choice. Within that inventory,
// opening an unrelated preview must not change consent. A different failure must.
export function previewChoice(container: HTMLElement, folders: readonly ReviewFolder[], t: Strings,
  failures: ReadonlySet<string>, defer: (shots: ReturnType<typeof previewExceptions>['shots']) => void,
  updateApproval: () => void, searchable = false) {
  const group = container.createDiv({ cls: 'editable-screenshots-exception-choice' });
  const details = group.createEl('details');
  const summary = details.createEl('summary');
  summary.createSpan({ text: t.affectedOriginals });
  const canPreview = folders.some((folder) => !folder.previous);
  const tools = searchable ? (canPreview ? t.returnForBoth : t.returnForSearch) : canPreview ? t.returnForPreview : '';
  summary.createSpan({ cls: 'editable-screenshots-return-list', text: t.backToInventory });
  if (tools) summary.createSpan({ cls: 'editable-screenshots-return-tools', text: tools });
  const list = details.createDiv({ cls: 'editable-screenshots-exception-files',
    attr: { tabindex: '0', role: 'region', 'aria-label': t.affectedOriginals } });
  let pending = previewExceptions(folders, failures);
  let find: ReturnType<typeof addAffectedFind> | undefined;
  const renderFiles = () => {
    find ??= addAffectedFind(list, t);
    find(showExceptionFiles(list, pending, t));
  };
  const label = group.createEl('label');
  const consentId = 'consent-' + crypto.randomUUID();
  const effectId = 'defer-effect-' + crypto.randomUUID();
  const include = label.createEl('input', { type: 'checkbox', attr: { 'aria-describedby': consentId } });
  const description = label.createSpan({ attr: { id: 'choice-' + crypto.randomUUID() } });
  group.createSpan({ text: t.consentEffect, attr: { id: consentId, hidden: '' } });
  // Keep the hypothetical outcome with Defer, separate from the current write count.
  const alternative = group.createDiv({ cls: 'editable-screenshots-defer-option' });
  const effect = alternative.createDiv({ cls: 'editable-screenshots-defer-effect', attr: { id: effectId } });
  const omit = new ButtonComponent(alternative);
  omit.buttonEl.setAttr('aria-describedby', effectId);
  // Retry needs the inventory visible before focus moves, ahead of the queued toggle event.
  const closeDetails = () => {
    details.open = false;
    container.removeClass('has-exception-files');
  };
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    container.toggleClass('has-exception-files', details.open);
    if (!details.open || !pending.count) return;
    renderFiles();
    group.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });
  const render = () => {
    include.checked = false;
    group.toggle(!!pending.count);
    if (!pending.count || !details.open) closeDetails();
    if (details.open) renderFiles();
    else list.empty();
    description.setText(pending.count ? t.includeUnseen(pending.count) : '');
    omit.buttonEl.toggle(pending.bulk);
    omit.setButtonText(pending.bulk ? t.withRemaining(t.deferGroup(pending.deferCount), pending.remaining) : '');
    effect.setText(deferralForecast(pending, t));
  };
  render();
  include.addEventListener('change', updateApproval);
  omit.onClick(() => {
    if (group.isConnected && pending.count) defer(pending.shots);
  });
  return {
    describedBy: description.id,
    get exceptions() { return pending.count; },
    closeDetails,
    allows: () => !pending.count || include.checked,
    refresh: (locked: boolean) => {
      if (locked) {
        closeDetails();
        include.checked = false;
        group.hide();
        group.empty();
        return;
      }
      const next = previewExceptions(folders, failures);
      if (next.failed.length === pending.failed.length && next.failed.every((path, i) => path === pending.failed[i])) return;
      pending = next;
      render();
      updateApproval();
    },
  };
}

// Find can highlight a different file. Identify the retry target from the same
// checked inventory as the button, including the frame's own filename.
export function failedPreviewLabel(file: Pick<PreviewAction, 'label' | 'position' | 'path'>): string {
  return file.position ? file.label + ' (' + baseName(file.path) + ')' : file.label;
}

// A crop can open successfully and still require a check. Only count each image once.
export function reviewPreviewAdvice(
  outcomes: ReadonlyMap<string, PreviewOutcome>, phase: 'initial' | 'retry' | 'rescan', t: Strings,
) {
  let opened = 0;
  const checks = { changed: 0, failed: 0, clipped: 0 };
  const first = new Map<PreviewOutcome, string>();
  for (const [path, outcome] of outcomes) {
    if (previewOpened(outcome)) opened++;
    if (outcome === 'changed' || outcome === 'failed' || outcome === 'clipped') checks[outcome]++;
    if (!first.has(outcome)) first.set(outcome, path);
  }
  const rescan = first.has('changed') || first.has('failed');
  const failed = first.get('failed');
  const target = first.get('changed') ?? failed ?? first.get('clipped');
  let text = phase === 'rescan' ? t.rescanPreview : phase === 'retry' ? t.retryPreview : t.initialPreview;
  if (first.has('changed')) text = t.reviewStale;
  else if (failed) text = t.reviewPreviewFailed;
  else if (first.has('clipped')) text = t.checkCrop;
  else if (opened) text = t.verifyPixelation;
  return { text, rescan, target, opened, checks };
}

// A failed preview must never shrink the denominator. A crop counts as opened and keeps its warning.
export function previewActivity(selected: number, previous: number, { opened, checks }: ReturnType<typeof reviewPreviewAdvice>, t: Strings): string {
  const unavailable = previous + checks.failed + checks.changed;
  if (selected <= unavailable) return '';
  const progress = unavailable ? t.previewSelected(opened, selected) : t.previewProgress(opened, selected);
  return progress + ' · ' + t.leftToPreview(selected - unavailable - opened);
}

// An opened crop can still need attention. Keep exceptions apart from both the total and the progress counter.
export function previewBreakdown(
  previous: number, returning: number, t: Strings, checks?: ReturnType<typeof reviewPreviewAdvice>['checks'], currentReturning = 0,
): string {
  // A single count covers all returns. Combine it with availability only for identical sets.
  const total = returning + currentReturning;
  const same = returning > 0 && returning === previous && !currentReturning;
  return [same ? t.returningWithoutPreview(returning) : total ? t.returningCount(total) : '',
    previous && !same ? t.previewUnavailable(previous) : '',
    checks?.changed ? t.previewChanges(checks.changed) : '',
    checks?.failed ? t.previewFailures(checks.failed) : '',
    checks?.clipped ? t.previewCrops(checks.clipped) : ''].filter(Boolean).join(' · ');
}

export function deferralNotice(count: number, t: Strings): string {
  return count ? t.deferredFiles(count) + '. ' + t.cancelResets : '';
}

export function reviewReminder(previous: number, deferred: number, canDefer: boolean, rescan: boolean, t: Strings): string {
  if (!previous && !deferred) return '';
  if (previous && !canDefer) return t.verifyPrevious + ' ' + t.previousDefer;
  if (!previous || rescan) return t.keepPrivate;
  return [t.deferFromReview, t.deferOrCancel, t.keepPrivate].join(' ');
}

// Older marks are unavailable in the editor after switching Originals folders without moving files.
export function verificationAdvice(checks: ReadonlySet<Check>, t: Strings): string {
  const steps = [];
  if (checks.has('image') || checks.has('frames')) steps.push(t.verifyPixelation);
  if (checks.has('previous')) steps.push(t.verifyPrevious);
  return steps.join(' ');
}

// A position belongs to a particular inventory. Match the same file across inventories by
// its complete vault path, even if a different frame now occupies its approved position.
type FramePositions = { role: string; approval?: string };

// Follow the editor's order without rewriting the approval record. Keep unverified files last.
export function currentFrameOrder(paths: readonly string[], current: BurnInDetails['frames'] | null) {
  if (!current || paths.length < 2) return paths;
  const position = (path: string) => current.get(path)?.number ?? Number.MAX_SAFE_INTEGER;
  return [...paths].sort((a, b) => position(a) - position(b));
}

export function framePositions(
  path: string, approved: BurnInDetails['frames'], current: BurnInDetails['frames'] | null, t: Strings,
): FramePositions | undefined {
  const before = approved.get(path);
  if (!before) return;
  const now = current?.get(path);
  const original = t.reviewFrames([before.number], before.total);
  if (now && now.number === before.number && now.total === before.total) {
    return { role: t.samePosition + ' · ' + original };
  }
  return {
    role: now ? t.currentPosition + ' · ' + t.reviewFrames([now.number], now.total) : t.unknownPosition,
    approval: t.approvedPosition + ' · ' + original,
  };
}

// Keep the report as a record of what was approved. Directions to the preview must use
// the fresh scan's positions, since the changed edit may have reordered or removed frames.
export function resultVerification(
  result: Pick<BurnInResult, 'paths' | 'issues'>, scan: Pick<ClearOriginals, 'pendingPaths' | 'frames'> | null,
  currentFolder: string, t: Strings, inline?: ReadonlySet<string>,
) {
  const checks = new Set<Check>();
  const failed = new Set(result.paths.failed);
  const changedStills = new Set<string>();
  const targets = new Map<string, { folder: string; name: string; numbers: number[]; total: number }>();
  for (const path of scan?.pendingPaths ?? []) {
    const frame = scan?.frames.get(path);
    const folder = frame ? parentPath(parentPath(path)) : parentPath(path);
    if (baseName(folder) !== currentFolder) {
      checks.add('previous');
      continue;
    }
    if (!failed.has(path) || result.issues.get(path)?.reason !== 'changed') continue;
    checks.add(frame ? 'frames' : 'image');
    if (inline?.has(path)) continue;
    const name = frame?.name ?? baseName(path);
    const key = folder + '/' + name;
    if (!frame && result.issues.get(path)?.file?.endsWith('.json')) changedStills.add(key);
    let target = targets.get(key);
    if (!target) {
      target = { folder, name, numbers: [], total: frame?.total ?? 0 };
      targets.set(key, target);
    }
    if (frame) target.numbers.push(frame.number);
  }
  // Keep the summary for targets without an inline check.
  const steps = [...targets].filter(([key]) => changedStills.size < 2 || !changedStills.has(key))
    .map(([, { folder, name, numbers, total }]) => {
      const screenshot = screenshotForOriginal(folder + '/' + name);
      return [t.previewPosition, screenshot, numbers.length ? t.reviewFrames(numbers, total) : ''].filter(Boolean).join(' · ');
    });
  const previous = checks.has('previous');
  return { steps, advice: verificationAdvice(checks, t), previous };
}

// Never offer a previous-folder mark or a position known only from the approval record.
export function fileCheck(
  path: string, ready: ReadonlySet<string>, frames: BurnInDetails['frames'] | null,
  currentFolder: string, t: Strings, preview?: Preview,
): FileCheck | undefined {
  if (!ready.has(path)) return { instruction: t.checkAvailability };
  const frame = frames?.get(path);
  const folder = frame ? parentPath(parentPath(path)) : parentPath(path);
  if (baseName(folder) !== currentFolder || !preview) return;
  return previewAction(path, folder, frame, t, preview);
}

function previewAction(path: string, folder: string, frame: FrameLabel | undefined,
  t: Strings, preview: Preview): PreviewAction {
  const screenshot = screenshotForOriginal(folder + '/' + (frame?.name ?? baseName(path)));
  const position = frame ? t.frameLabel(frame.number, frame.total) : '';
  const label = position ? screenshot + ' · ' + position : screenshot;
  return { path, action: frame ? t.checkFrame(frame.number) : t.openPreview, label, screenshot, position,
    retry: frame ? t.retryFrame(frame.number, frame.total) : t.retryScreenshot,
    open: (returned) => preview(path, label, returned) };
}

// Only the checked inventory supplies targets, including on first approval. Rendering a row reads no image.
export function reviewCheck(path: string, location: Pick<ReviewFolder, 'folder' | 'previous'>,
  frames: BurnInDetails['frames'], t: Strings, preview: Preview) {
  if (location.previous) return;
  return previewAction(path, location.folder, frames.get(path), t, preview);
}

function previewButton(container: HTMLElement, check: PreviewAction, t: Strings, description?: string,
  navigation?: ReviewNavigation, onRecord?: () => void) {
  const state = container.createDiv({
    cls: 'editable-screenshots-preview-state', attr: { role: 'status', id: 'preview-state-' + crypto.randomUUID() },
  });
  const display = (outcome: PreviewOutcome) => {
    // Keep the reason for a lost opened count with that specific file, including after a folder toggle.
    if (navigation?.failedRechecks.has(check.path)) {
      state.empty();
      const details = state.createEl('details');
      const summary = disclosure(details);
      summary.createSpan({ text: t.previewState[outcome] });
      summary.setAttr('aria-label', [t.previewState[outcome], check.label].join(' · '));
      details.createDiv({ text: outcome === 'failed' ? t.previewRecheck : t.changedRecheck });
      details.addEventListener('toggle', () => {
        if (details.open) details.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      });
    } else state.setText(t.previewState[outcome]);
    container.addClass('has-preview-state');
    state.toggleClass('is-unresolved', outcome !== 'opened' && outcome !== 'full');
  };
  const prior = navigation?.outcomes.get(check.path);
  if (prior) display(prior);
  const returned: PreviewReturn = (outcome) => {
    const recorded = navigation?.recordPreview(check.path, outcome) ?? outcome;
    if (state.isConnected) display(recorded);
    onRecord?.();
  };
  const show = () => check.open(returned);
  const open = new ButtonComponent(container).setButtonText(check.action).onClick(show);
  container.addClass('has-preview');
  open.buttonEl.addClass('editable-screenshots-open-preview');
  open.buttonEl.setAttr('aria-label', check.action + ' · ' + check.label);
  const status = [description, state.id].filter(Boolean).join(' ');
  open.buttonEl.setAttr('aria-describedby', status);
  navigation?.previews.set(container, { label: check.label, status, show });
  return { button: open.buttonEl, check, returned, path: check.path, label: check.label };
}

function showChange(row: HTMLElement, path: string, message: string, t: Strings, reveal?: Reveal,
  record?: { navigation: ReviewNavigation; index?: ReviewFile[] }): void {
  row.addClass('editable-screenshots-retry');
  const tools = record && row.createEl('details', { cls: 'editable-screenshots-record-tools' });
  const heading = tools ? disclosure(tools) : row;
  const label = heading.createSpan({ cls: 'editable-screenshots-change' });
  setIcon(label.createSpan({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
  label.createSpan({ text: message });
  if (tools && record) {
    record.navigation.track(path, tools);
    heading.createSpan({ text: t.fileTools, cls: 'editable-screenshots-tools-label' });
    heading.setAttr('aria-label', [message, t.fileTools, path].join(' · '));
    // Index the nested path so Find opens the disclosure only for a record match.
    const body = tools.createDiv();
    record.index?.push({ row: body, path });
    showProblemPath(body, path, t, { reveal });
  } else showProblemPath(row, path, t, { reveal });
}

// The scan's frame map can contain deferred files too. Only an approved path
// establishes a former position, even if a different frame has the same name.
export function movedFrames(
  result: Pick<BurnInResult, 'frames' | 'paths' | 'changedEdits'> | null, current: BurnInDetails['frames'],
): Map<string, number> {
  const moved = new Map<string, number>();
  if (!result) return moved;
  const compare = (path: string) => {
    const before = result.frames.get(path);
    const now = current.get(path);
    if (before && now && before.number !== now.number) moved.set(path, before.number);
  };
  result.paths.failed.forEach(compare);
  result.paths.burned.forEach(compare);
  for (const paths of result.changedEdits.values()) paths.forEach(compare);
  return moved;
}

// Show positions from the fresh inventory. The previous result supplies context only, never write targets.
function showScreenshot(
  list: HTMLElement, { folder, previous }: ReviewFolder, shot: ReviewFolder['screenshots'][number], t: Strings,
  changed: ReadonlyMap<string, string>, moved: ReadonlyMap<string, number>,
  addPreview: (row: HTMLElement, image: string, description?: string) => boolean,
  navigation: ReviewNavigation, reveal?: Reveal, index?: ReviewFile[],
): HTMLElement {
  const item = list.createEl('li');
  if (!shot.frames.length) {
    item.addClass('is-review-file');
    setIcon(item.createSpan({ cls: 'editable-screenshots-review-icon', attr: { 'aria-hidden': 'true' } }), 'image');
    item.createEl('bdi', { text: shot.name });
    const image = folder + '/' + shot.name;
    const path = changed.get(image);
    index?.push({ row: item, previous, ...screenshotSearchPaths(folder, shot.name, false) });
    addPreview(item, image);
    if (path === image) showChange(item, path, t.changedSinceApproval, t, reveal);
    else if (path) showChange(item, path, t.recordChangedSinceApproval, t, reveal, { navigation, index });
    return item;
  }
  const sequence = item.createEl('details');
  const summary = disclosure(sequence);
  index?.push({ row: summary, previous, key: folder + '/' + shot.name, ...screenshotSearchPaths(folder, shot.name, true) });
  summary.createEl('bdi', { text: shot.name });
  summary.createSpan({
    cls: 'editable-screenshots-review-count',
    text: t.reviewFrames(shot.frames.map(({ number }) => number), shot.totalFrames),
  });
  const files = sequence.createEl('ul');
  const records = new Map<string, number[]>();
  let hasChanges = false;
  for (const { number, file } of shot.frames) {
    const row = files.createEl('li');
    // The sequence heading can scroll behind the sticky folder header. Keep the
    // screenshot name with the active frame without replacing its exact vault path.
    row.addClass('is-review-file');
    const identity = row.createSpan({ cls: 'editable-screenshots-review-frame' });
    identity.createEl('bdi', { cls: 'editable-screenshots-frame-parent', text: shot.name });
    const image = folder + '/' + file;
    const before = moved.get(image);
    const position = identity.createSpan({ text: t.reviewFrame(number) });
    const history = before === undefined ? undefined : identity.createSpan({
      cls: 'editable-screenshots-frame-before', text: t.previousFrame(before), attr: { id: 'before-' + crypto.randomUUID() },
    });
    if (history) position.addClass('editable-screenshots-frame-now');
    index?.push({ row, previous, path: image, sequence: previous ? undefined : folder + '/' + shot.name });
    const path = changed.get(image);
    if (path !== image) identity.createEl('bdi', { cls: 'editable-screenshots-frame-file', text: file });
    if (addPreview(row, image, history?.id)) sequence.open = true;
    if (!path) continue;
    hasChanges = true;
    if (path === image) showChange(row, path, t.changedSinceApproval, t, reveal);
    sequence.open = true;
    if (path !== image) {
      const affected = records.get(path) ?? [];
      affected.push(number);
      records.set(path, affected);
    }
  }
  for (const [record, numbers] of records) {
    const row = files.createEl('li');
    row.addClass('is-record-only');
    files.prepend(row);
    const message = numbers.length === shot.frames.length ? t.recordChangedSinceApproval
      : t.recordChangedSinceApproval + ' · ' + t.reviewFrames(numbers, shot.totalFrames);
    showChange(row, record, message, t, reveal, { navigation, index });
  }
  if (hasChanges) summary.addClass('has-changes');
  if (hasChanges) summary.createSpan({ cls: 'editable-screenshots-collapsed-change', text: t.changedSinceApproval });
  return sequence;
}

type BatchFolder = Pick<ReviewFolder, 'folder' | 'previous' | 'count'>;

// Totals refer to confirmed targets only. A skipped record is not an Original in the batch.
export function reviewScope(folders: BatchFolder[], t: Strings): string {
  const prior = folders.filter(({ previous }) => previous);
  const total = (list: BatchFolder[]) => list.reduce((sum, { count }) => sum + count, 0);
  return t.reviewScope(total(folders), folders.length, total(prior), prior.length);
}

// Keep only the approved folder names and counts when the settings window is reopened.
export function batchLocations(folders: BatchFolder[], t: Strings) {
  return {
    summary: reviewScope(folders, t),
    paths: folders.map(({ folder, previous, count }) =>
      [folder, previous ? t.previousFolder : '', t.reviewCount(count)].filter(Boolean).join(' · ')),
  };
}

function folderNavigation(container: HTMLElement, folders: ReviewFolder[], headers: HTMLElement[], t: Strings): void {
  if (folders.length < 2) return;
  const jump = (index: number) => {
    const header = headers[index];
    if (!header) return;
    header.closest('details')!.open = true;
    header.scrollIntoView({ block: 'start', behavior: 'instant' });
    header.focus({ preventScroll: true });
  };
  const menu = new DropdownComponent(container).addOption('', t.jumpToFolder);
  menu.selectEl.setAttr('aria-label', t.jumpToFolder);
  batchLocations(folders, t).paths.forEach((location, index) => menu.addOption(String(index), location));
  menu.setValue('').onChange((value) => {
    if (!value) return;
    menu.setValue('');
    jump(Number(value));
  });
}

/** Collapsing a folder never changes the confirmed batch. */
export function showBurnInReview(
  container: HTMLElement, review: BurnInReview, t: Strings, result: BurnInResult | null,
  navigation: ReviewNavigation, createPreview: (deferral: PreviewDeferral) => Preview, rescanned: ReadonlySet<string>,
  returning: { paths: ReadonlySet<string>; previous: number; current: number },
  deferral: { hasScreenshots: boolean; onOutcome(): void; showInventory(): void; defer(path: string, original: string, count: number): void }, reveal?: Reveal,
): string | undefined {
  container.addClass('editable-screenshots-burn');
  container.toggleClass('has-find', navigation.searchable);
  navigation.focusRescan = false;
  if (!review.count) {
    // Keep deferred files reachable by name even when the last included folder is unchecked.
    const anchor = navigation.searchable ? container.createDiv() : undefined;
    const empty = container.createDiv({ cls: 'editable-screenshots-verify', text: deferral.hasScreenshots ? t.shotsDeferred : t.allDeferred,
      attr: { id: 'empty-' + crypto.randomUUID(), tabindex: '-1' } });
    if (anchor) {
      anchor.hide();
      addReviewSearch(anchor, [], empty, t, navigation);
    }
    return empty.id;
  }
  const scope = container.createDiv({ cls: 'editable-screenshots-review-scope' });
  const index: ReviewFile[] | undefined = navigation.searchable ? [] : undefined;
  const summary = scope.createDiv();
  const total = summary.createEl('strong', { text: reviewScope(review.folders, t), attr: { id: 'batch-' + crypto.randomUUID() } });
  const hint = summary.createDiv({
    cls: 'editable-screenshots-review-included', text: index ? t.findScope : t.reviewAll, attr: { id: 'included-' + crypto.randomUUID() },
  });
  const headers: HTMLElement[] = [];
  const inventory = container.createDiv({
    cls: 'editable-screenshots-review',
    attr: { role: 'region', 'aria-labelledby': total.id, 'aria-describedby': hint.id, tabindex: '0' },
  });
  const changed = changedSinceReview(result);
  const moved = movedFrames(result, review.frames);
  type Target = ReturnType<typeof previewButton> & { original: string; count: number };
  const targets = new Map<string, Target>();
  // The sequence action skips all marked frames, even if just one preview failed.
  const deferAction = ({ check, count }: Target) =>
    t.withRemaining(check.position ? t.deferSequence : t.deferShot, review.count - count);
  const preview = createPreview((path) => {
    const target = targets.get(path);
    if (!target?.button.isConnected || !canDeferPreview(navigation.outcomes.get(path))) return;
    const { screenshot } = target.check;
    return { action: deferAction(target), screenshot, apply: () => {
      if (target.button.isConnected) deferral.defer(path, target.original, target.count);
    } };
  });
  let refreshInstruction: (() => void) | undefined;
  const following = (path: string) => unopenedAfter([...targets.values()], path, navigation.outcomes);
  const watchPreview: Preview = (path, label, returned) => preview(path, label, returned, following(path));
  for (const location of review.folders) {
    const { folder, previous, count, screenshots } = location;
    // The editor can't load older marks, even when the previous record hasn't changed.
    const group = inventory.createEl('details', { cls: 'editable-screenshots-review-folder' });
    group.open = true;
    navigation.track(folder, group);
    const summary = disclosure(group);
    headers.push(summary);
    summary.createEl('bdi', { text: folder });
    if (previous) summary.createSpan({ text: t.previousFolder, cls: 'editable-screenshots-review-previous' });
    summary.createSpan({ text: t.reviewCount(count), cls: 'editable-screenshots-review-count' });
    const list = group.createEl('ul');
    for (const shot of screenshots) {
      const original = folder + '/' + shot.name;
      const addPreview = (row: HTMLElement, image: string, description?: string) => {
        const history = returning.paths.has(image) ? row.createSpan({
          cls: 'editable-screenshots-was-deferred', text: t.wasDeferred, attr: { id: 'return-' + crypto.randomUUID() },
        }) : undefined;
        const check = reviewCheck(image, location, review.frames, t, watchPreview);
        if (!check) return false;
        const describedBy = [description, history?.id].filter(Boolean).join(' ');
        const control = previewButton(row, check, t, describedBy, navigation, () => {
          deferral.onOutcome();
          refreshInstruction?.();
        });
        targets.set(image, { ...control, original, count: shot.frames.length || 1 });
        return true;
      };
      const start = index?.length ?? 0;
      const row = showScreenshot(list, location, shot, t, changed, moved, addPreview, navigation, reveal, index);
      // Include frame paths and changed edit records in the same jump as their parent.
      if (index) {
        for (let i = start; i < index.length; i++) {
          const entry = index[i]!;
          entry.previous = previous;
          entry.restoreKey = previous ? folder : original;
          entry.restoreCount = previous ? count : shot.frames.length || 1;
        }
      }
      if (row.tagName === 'DETAILS') navigation.track(original, row as HTMLDetailsElement);
      if (!previous) {
        const path = folder + '/' + (shot.frames[0]?.file ?? shot.name);
        const target = row.querySelector<HTMLElement>(':scope > summary') ?? row;
        const remaining = review.count - (shot.frames.length || 1);
        const action = t.withRemaining(t.deferRow, remaining);
        const button = new ButtonComponent(target).setButtonText(action);
        button.buttonEl.addClass('editable-screenshots-row-defer');
        button.buttonEl.setAttr('aria-label', [action, shot.frames.length ? t.deferSequence : t.deferShot, original].join(' · '));
        button.onClick((event) => {
          event.preventDefault();
          event.stopPropagation();
          if (button.buttonEl.isConnected) deferral.defer(path, original, shot.frames.length || 1);
        });
      }
    }
  }
  folderNavigation(scope, review.folders, headers, t);
  inventory.addEventListener('focusin', (event) => {
    inventory.toggleClass('has-preview-focus', (event.target as HTMLElement).hasClass('editable-screenshots-open-preview'));
  });
  inventory.addEventListener('focusout', () => inventory.removeClass('has-preview-focus'));
  const search = index ? addReviewSearch(inventory, index, hint, t, navigation) : undefined;
  if (!search) navigation.attach(inventory);
  const summaryControls: HTMLElement[] = [scope, inventory];
  if (search) summaryControls.push(search);
  if (review.unchecked.length) {
    const skipped = container.createEl('details', { cls: 'editable-screenshots-review-skipped' });
    summaryControls.push(skipped);
    navigation.trackSkipped(skipped);
    const syncSkipped = () => inventory.toggleClass('has-skipped-open', skipped.open);
    syncSkipped();
    skipped.addEventListener('toggle', syncSkipped);
    const summary = disclosure(skipped);
    summary.createSpan({ text: t.reviewSkipped(review.unchecked.length) });
    // Opening the explanation shortens the inventory. Keep the final folder in view for readers at the end.
    summary.addEventListener('click', () => {
      if (skipped.open || navigation.query.trim() || !inventory.scrollTop
        || inventory.scrollHeight - inventory.scrollTop - inventory.clientHeight > 1) return;
      inventory.win.requestAnimationFrame(() => { inventory.scrollTop = inventory.scrollHeight; });
    });
    showFiles(labelledFiles(skipped, summary), review.unchecked, review, t);
  }
  // Keep the decision visible even when the changed file is far down the scrolling inventory.
  const previous = review.folders.reduce((sum, folder) => sum + (folder.previous ? folder.count : 0), 0);
  const canDefer = review.folders.length > 1 || review.deferred.length > 0;
  const guidance = container.createDiv({
    cls: 'editable-screenshots-verify',
    attr: { id: 'verify-' + crypto.randomUUID(), role: 'group', 'aria-label': t.reviewSummary, tabindex: '-1' },
  });
  // This is a focus destination only. Repeating the shortcut cannot approve a batch.
  const focusSummary = () => {
    if (!guidance.isConnected) return;
    guidance.focus({ preventScroll: true });
    guidance.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  };
  const skip = new ButtonComponent(search ?? scope).setButtonText(t.skipToSummary).onClick(focusSummary);
  skip.buttonEl.addClass('editable-screenshots-skip-summary');
  skip.buttonEl.createEl('kbd', { text: altLabel(t) + '+' + t.keyEnd, attr: { 'aria-hidden': 'true' } });
  skip.buttonEl.setAttr('aria-controls', guidance.id);
  skip.buttonEl.setAttr('aria-keyshortcuts', 'Alt+End');
  for (const region of summaryControls) {
    region.addEventListener('keydown', (event) => {
      if (!isSummaryShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      focusSummary();
    });
  }
  const notes = createDiv();
  notes.addClass('editable-screenshots-review-notes');
  const reminder = notes.createSpan({ attr: { id: 'reminder-' + crypto.randomUUID() } });
  const fallback = notes.createSpan({ cls: 'editable-screenshots-rescan-fallback', attr: { id: 'fallback-' + crypto.randomUUID() } });
  const updateNotes = (rescan: boolean, retryFailed: boolean) => {
    reminder.setText(reviewReminder(previous, review.deferred.length, canDefer, rescan, t));
    fallback.setText(retryFailed ? t.reviewRescanFallback : '');
    guidance.setAttr('aria-describedby', [overview.id, reminder.textContent && reminder.id, retryFailed && fallback.id].filter(Boolean).join(' '));
  };
  const overview = guidance.createDiv({ cls: 'editable-screenshots-preview-progress', attr: { id: 'overview-' + crypto.randomUUID() } });
  const decision = overview.createDiv({ cls: 'editable-screenshots-review-decision' });
  decision.createEl('strong', { cls: 'editable-screenshots-preview-subset', text: t.previewScope(review.count) });
  // Name exceptions before progress, including when every available preview has opened.
  const alert = decision.createDiv({ cls: 'editable-screenshots-review-exceptions' });
  setIcon(alert.createDiv({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
  const exceptions = alert.createDiv({ cls: 'editable-screenshots-preview-checks' });
  const showChecks = (text: string) => {
    exceptions.setText(text);
    decision.toggleClass('has-checks', !!text);
  };
  const current = targets.size ? overview.createSpan() : undefined;
  if (current) {
    guidance.setAttr('aria-live', 'polite');
    guidance.setAttr('aria-atomic', 'true');
    const jump = new ButtonComponent(overview);
    jump.buttonEl.addClass('editable-screenshots-goto-preview');
    const defer = new ButtonComponent(overview);
    defer.buttonEl.addClass('editable-screenshots-defer-failed');
    const outcome = overview.createSpan({ cls: 'editable-screenshots-announcement', attr: { id: 'defer-one-' + crypto.randomUUID() } });
    defer.buttonEl.setAttr('aria-describedby', outcome.id);
    const priority = guidance.createSpan();
    const inclusion = priority.createSpan({ attr: { id: 'failed-' + crypto.randomUUID() } });
    const instruction = priority.createSpan({ attr: { id: 'preview-advice-' + crypto.randomUUID() } });
    let target: Target | undefined;
    defer.onClick(() => {
      if (!target?.button.isConnected || navigation.outcomes.get(target.path) !== 'failed') return;
      deferral.defer(target.path, target.original, target.count);
    });
    jump.onClick(() => {
      const file = target;
      if (!file?.button.isConnected) return;
      deferral.showInventory();
      // Only the explicit full-image action may bypass the saved crop on entry.
      const outcome = navigation.outcomes.get(file.path);
      const open = outcome === 'clipped'
        ? () => preview(file.path, file.label, file.returned, following(file.path), true)
        : outcome === 'failed' ? () => file.button.click() : undefined;
      navigation.goToPreview(file.button, open);
    });
    const phase = rescanned.size ? 'rescan' : changed.size ? 'retry' : 'initial';
    refreshInstruction = () => {
      // The jump focuses the failed file's button. Find may still point at an unrelated screenshot.
      // Keep outcomes for Include again, but count only files in the current write set.
      const active = deferral.hasScreenshots ? new Map([...navigation.outcomes].filter(([path]) => targets.has(path))) : navigation.outcomes;
      const advice = reviewPreviewAdvice(active, phase, t);
      const file = advice.target ? targets.get(advice.target) : undefined;
      target = file;
      const needsRetry = !!file && navigation.outcomes.get(file.path) === 'failed';
      // The exact file and approval consequence belong together above both recovery actions.
      if (needsRetry && priority.parentElement !== overview) current.after(priority);
      if (!needsRetry && priority.parentElement === overview) overview.after(priority);
      guidance.toggleClass('has-retry', needsRetry);
      defer.buttonEl.toggle(needsRetry);
      if (needsRetry && file) {
        const action = deferAction(file);
        defer.setButtonText(action);
        defer.buttonEl.setAttr('aria-label', action + ' · ' + file.check.screenshot);
        outcome.setText(t.deferTogether(file.count, review.count - file.count));
      } else {
        outcome.empty();
        defer.buttonEl.removeAttribute('aria-label');
      }
      const activity = previewActivity(review.count, previous, advice, t);
      current.setText(activity);
      current.toggle(!!activity);
      showChecks(previewBreakdown(previous, returning.previous, t, advice.checks, returning.current));
      const showFull = file && navigation.outcomes.get(file.path) === 'clipped';
      if (needsRetry) jump.buttonEl.setAttr('aria-describedby', inclusion.id);
      else if (showFull) jump.buttonEl.setAttr('aria-describedby', instruction.id);
      else jump.buttonEl.removeAttribute('aria-describedby');
      jump.buttonEl.toggle(!!file);
      jump.buttonEl.empty();
      if (file) {
        const { label, screenshot, position, retry } = file.check;
        const action = needsRetry ? retry : showFull ? t.showFullImage : t.goToPreview;
        jump.buttonEl.setAttr('aria-label', action + ' · ' + (needsRetry ? screenshot : label));
        if (needsRetry) {
          const frame = review.frames.get(file.path);
          jump.setButtonText(frame ? t.retryFrameShort(frame.number) : t.retryScreenshot);
        } else {
          jump.buttonEl.createSpan({ text: action + ' ·' });
          const name = baseName(screenshot);
          const path = jump.buttonEl.createEl('bdi');
          if (name !== screenshot) path.createSpan({ cls: 'editable-screenshots-jump-folder', text: screenshot.slice(0, -name.length) });
          path.createSpan({ cls: 'editable-screenshots-jump-name', text: name });
          if (position) jump.buttonEl.createSpan({ text: '· ' + position });
        }
      } else jump.buttonEl.removeAttribute('aria-label');
      inclusion.empty();
      if (needsRetry && file) {
        if (advice.checks.failed > 1) inclusion.createSpan({ text: t.retryTarget(advice.checks.failed) + ' · ' });
        inclusion.createEl('bdi', { text: failedPreviewLabel(file.check) });
        inclusion.append(' ' + t.stillIncluded(!!file.check.position) + ' ');
      }
      instruction.setText(advice.text);
      instruction.toggleClass('editable-screenshots-inventory-instruction', !advice.target);
      priority.toggleClass('is-unresolved', advice.rescan);
      updateNotes(advice.rescan, needsRetry && navigation.failedRetries.has(file.path));
      navigation.focusRescan = advice.rescan;
    };
    refreshInstruction();
  } else {
    showChecks(previewBreakdown(previous, returning.previous, t, undefined, returning.current));
    updateNotes(false, false);
  }
  guidance.appendChild(notes);
  return guidance.id;
}

// Refer to the visible label. Obsidian turns an aria-label on the list into a tooltip over the actions.
function labelledFiles(group: HTMLDetailsElement, summary: HTMLElement): HTMLElement {
  summary.id = 'files-' + crypto.randomUUID();
  return group.createEl('ul', { attr: { 'aria-labelledby': summary.id } });
}

// Each settings pop-out should mark only its most recent copy as current.
const copiedPathReset = new WeakMap<Document, () => void>();

// Only the vault-relative path printed alongside this control goes to the clipboard.
export function showProblemPath(
  row: HTMLElement, path: string, t: Strings,
  { role, approval, reveal, check, image }: { role?: string; approval?: string; reveal?: Reveal; check?: FileCheck; image?: boolean },
): void {
  const line = row.createDiv({ cls: 'editable-screenshots-problem-path' });
  const description = line.createDiv({ cls: 'editable-screenshots-path-description', attr: { id: 'path-' + crypto.randomUUID() } });
  if (role && approval) {
    const positions = description.createDiv({ cls: 'editable-screenshots-frame-positions' });
    positions.createEl('strong', { text: role });
    positions.createSpan({ text: approval });
  } else if (role) description.createSpan({ text: role });
  const name = description.createEl('bdi', { text: path });
  if (check && 'instruction' in check) description.createDiv({ cls: 'editable-screenshots-file-instruction', text: check.instruction });
  const button = new ButtonComponent(line);
  const copyLabel = (label: string) => {
    button.setButtonText(label);
    const fileRole = role ?? (image ? t.failedImagePaths : isScreenshotPath(path) ? t.fileRole.original : t.fileRole.record);
    button.buttonEl.setAttr('aria-label', [label, fileRole, baseName(path)].join(' · '));
  };
  copyLabel(t.copyPath);
  button.buttonEl.setAttr('aria-describedby', description.id);
  const feedback = row.createDiv({ attr: { role: 'status', id: 'copy-' + crypto.randomUUID() } });
  const win = row.win;
  let reset: number | undefined;
  const clearCopied = () => {
    if (copiedPathReset.get(win.document) !== clearCopied) return;
    copiedPathReset.delete(win.document);
    win.clearTimeout(reset);
    copyLabel(t.copyPath);
    feedback.empty();
  };
  if (reveal && isVaultFolderPath(path)) {
    line.addClass('has-file-actions');
    const locate = new ButtonComponent(line).setButtonText(t.revealPath);
    locate.buttonEl.setAttr('aria-describedby', description.id);
    locate.onClick(async () => {
      try {
        await reveal(path);
      } catch {
        clearCopied();
        feedback.className = 'editable-screenshots-copy-error';
        feedback.setText(t.revealFailed);
      }
    });
  }
  if (check && 'open' in check) previewButton(line, check, t, description.id);
  let manual: HTMLInputElement | undefined;
  button.onClick(async () => {
    clearCopied();
    feedback.empty();
    try {
      await win.navigator.clipboard.writeText(path);
    } catch {
      if (!line.isConnected) return;
      feedback.className = 'editable-screenshots-copy-error';
      feedback.setText(t.copyPathFailed(shortcutLabel(t, 'KeyC')));
      if (!manual) {
        manual = description.createEl('input', { type: 'text', attr: {
          readonly: '', 'aria-label': role ?? t.copyPath, 'aria-describedby': feedback.id, spellcheck: 'false',
        } });
        line.addClass('has-manual-path');
        manual.value = path;
        manual.addEventListener('focus', function () { this.select(); });
        manual.addEventListener('copy', () => copiedPathReset.get(win.document)?.());
        name.hide();
      }
      // The clipboard prompt may finish after the user has moved on to another file.
      if (win.document.activeElement === button.buttonEl) manual.focus();
      return;
    }
    if (manual) {
      if (manual === win.document.activeElement) button.buttonEl.focus();
      line.removeClass('has-manual-path');
      manual.remove();
      manual = undefined;
      name.show();
    }
    copiedPathReset.get(win.document)?.();
    if (!line.isConnected) return;
    copiedPathReset.set(win.document, clearCopied);
    copyLabel(t.pathCopied);
    feedback.className = 'editable-screenshots-announcement';
    feedback.setText(t.pathCopied);
    reset = win.setTimeout(clearCopied, 1800);
  });
}

// A metadata-only scan may have no evidence for the missing image's extension.
export function recoveryPaths(path: string, issue: FileIssue, t: Strings) {
  const labels = t.fileRole;
  const paths = new Map<string, string>();
  const unknown = ['invalid', 'newer', 'unsupported', 'access'].includes(issue.reason);
  if (issue.reason !== 'missingRecord') {
    let role = unknown ? labels.unverified : labels.record;
    if (path.endsWith('.frames')) role = labels.folder;
    if (isScreenshotPath(path)) role = issue.reason === 'missingImage' ? labels.expected : labels.original;
    paths.set(path, role);
  }
  if (issue.file && issue.file !== path) {
    let role = isScreenshotPath(issue.file) ? labels.original : labels.record;
    if (issue.reason === 'missingImage') role = labels.expected;
    if (issue.reason === 'missingRecord') role = labels.expectedRecord;
    paths.set(issue.file, role);
  }
  for (const { number, file } of issue.missing ?? []) paths.set(file, labels.expectedFrame(number));
  return Array.from(paths, ([path, role]) => ({ path, role }));
}

// A fresh scan can offer a retry for only some files with the same underlying problem.
export function groupedFiles(paths: string[], issues: BurnInDetails['issues'], t: Strings, ready?: ReadonlySet<string>) {
  const groups: { advice: string; paths: [string, ...string[]]; record?: string }[] = [];
  const byRecord = new Map<string, string[]>();
  const byAdvice = new Map<string, string[]>();
  for (const path of paths) {
    const issue = issues.get(path);
    // One edit can protect several approved frames. Identically named sequences in other folders are separate.
    if (issue?.reason === 'changed' && issue.file?.endsWith('.json') && isScreenshotPath(path)) {
      const record = issue.file;
      const affected = byRecord.get(record);
      if (affected) affected.push(path);
      else {
        const entries: [string] = [path];
        groups.push({ record, paths: entries, advice: '' });
        byRecord.set(record, entries);
      }
      continue;
    }
    const advice = issue ? recoveryAdvice(t, issue.reason, !!ready?.has(path)) : '';
    const matches = byAdvice.get(advice);
    if (matches) matches.push(path);
    else {
      const entries: [string, ...string[]] = [path];
      groups.push({ advice, paths: entries });
      if (advice) byAdvice.set(advice, entries);
    }
  }
  for (const group of groups) {
    if (group.record) group.advice = t.recordChange(group.paths.length > 1, group.paths.some((path) => ready?.has(path)));
  }
  return groups;
}

// Show the cause once and keep each affected image and its own copy action visible directly below it.
function showChangedRecord(
  row: HTMLElement, record: string, paths: readonly string[], details: BurnInDetails, t: Strings,
  current: BurnInDetails['frames'] | null, reveal?: Reveal, checkFile?: CheckFile,
): void {
  showProblemPath(row, record, t, { role: t.fileRole.changedRecord, reveal });
  const frames = paths.map((path) => details.frames.get(path));
  const first = frames[0];
  if (first) {
    const heading = row.createDiv({ cls: 'editable-screenshots-file-frame' });
    heading.createEl('bdi', { text: first.name });
    const positions = t.reviewFrames(frames.flatMap((f) => f ? [f.number] : []), first.total);
    heading.createSpan({ text: t.approvedPosition + ' · ' + positions });
  }
  for (const path of currentFrameOrder(paths, current)) {
    const positions = framePositions(path, details.frames, current, t);
    showProblemPath(row, path, t, { role: t.fileRole.original, ...positions, check: checkFile?.(path) });
  }
}

function fileDetails(row: HTMLElement, label: HTMLElement, t: Strings): HTMLDetailsElement {
  const tools = row.createEl('details');
  const summary = tools.createEl('summary', { text: t.fileTools });
  summary.setAttr('aria-describedby', label.id);
  return tools;
}

// For mixed results, put each current position and its preview together. If even
// one frame can't be verified, keep the full diagnosis next to the affected path.
function showFrameChecks(
  row: HTMLElement, record: string, paths: readonly string[], details: BurnInDetails,
  current: BurnInDetails['frames'], checkFile: CheckFile, t: Strings, reveal?: Reveal,
): boolean {
  const checks = [];
  for (const path of currentFrameOrder(paths, current)) {
    const positions = framePositions(path, details.frames, current, t);
    const check = checkFile(path);
    if (!positions || !current.has(path) || !check || !('open' in check)) return false;
    checks.push({ check, positions });
  }
  const first = checks[0];
  if (!first || checks.some(({ check }) => check.screenshot !== first.check.screenshot)) return false;
  const heading = row.createDiv({
    cls: 'editable-screenshots-check-heading', attr: { id: 'check-' + crypto.randomUUID() },
  });
  heading.createEl('strong', { text: t.previewPosition + ' · ' });
  heading.createEl('bdi', { text: first.check.screenshot });
  for (const { check, positions } of checks) {
    const entry = row.createDiv({ cls: 'editable-screenshots-frame-check' });
    const label = entry.createDiv({
      cls: 'editable-screenshots-frame-positions', attr: { id: 'position-' + crypto.randomUUID() },
    });
    label.createEl('strong', { text: positions.role });
    if (positions.approval) label.createSpan({ text: positions.approval });
    previewButton(entry, check, t, label.id);
  }
  const tools = fileDetails(row, heading, t);
  tools.addClass('editable-screenshots-frame-tools');
  showProblemPath(tools, record, t, { role: t.fileRole.changedRecord, reveal });
  for (const { check, positions } of checks) showProblemPath(tools, check.path, t, positions);
  return true;
}

// Historical stills keep their grouped paths even though the old preview is no longer available.
type ChangedStill = { image: string; check?: PreviewAction };

function showChangedStills(list: HTMLElement, stills: Map<string, ChangedStill>, t: Strings, reveal?: Reveal): void {
  const row = list.createEl('li', { cls: 'editable-screenshots-file editable-screenshots-changed-stills has-remedy' });
  row.createDiv({ cls: 'editable-screenshots-file-help', text: t.changedStills(stills.size) });
  for (const [record, { image, check }] of stills) {
    const entry = row.createDiv({ cls: 'editable-screenshots-changed-still' });
    const name = entry.createEl('bdi', { text: check?.label ?? screenshotForOriginal(image), attr: { id: 'still-' + crypto.randomUUID() } });
    if (check) previewButton(entry, check, t);
    const tools = fileDetails(entry, name, t);
    showProblemPath(tools, record, t, { role: t.fileRole.changedRecord, reveal });
    showProblemPath(tools, image, t, { role: t.fileRole.original });
  }
}

// Keep the first complete example with its remedy. Expanding the group reveals every remaining path in place.
function showFiles(
  list: HTMLElement, paths: string[], details: BurnInDetails, t: Strings,
  { ready, changes, originals, reveal, current, checkFile, historical, inline }: {
    ready?: ReadonlySet<string>; changes?: BurnInResult['changedEdits']; originals?: boolean; reveal?: Reveal;
    current?: BurnInDetails['frames'] | null;
    checkFile?: CheckFile;
    historical?: boolean;
    inline?: Set<string>;
  } = {},
): void {
  const groups = groupedFiles(paths, details.issues, t, ready);
  const stills = new Map<string, ChangedStill>();
  for (const { record, paths: affected } of groups) {
    const image = affected[0];
    if (!record || affected.length !== 1 || details.frames.has(image)) continue;
    const check = checkFile?.(image);
    if (historical && ready?.has(image)) stills.set(record, { image });
    else if (check && 'open' in check) stills.set(record, { image, check });
  }
  for (const group of groups) {
    if (stills.size > 1 && group.record && stills.has(group.record)) continue;
    const row = list.createEl('li', { cls: 'editable-screenshots-file' });
    if (group.advice) row.addClass('has-remedy');
    const remedy = group.advice ? row.createDiv({ cls: 'editable-screenshots-file-help', text: group.advice }) : null;
    if (group.record) {
      if (inline && groups.length > 1 && current && checkFile
        && showFrameChecks(row, group.record, group.paths, details, current, checkFile, t, reveal)) {
        for (const path of group.paths) inline.add(path);
        continue;
      }
      showChangedRecord(row, group.record, group.paths, details, t, current ?? null, reveal, checkFile);
      continue;
    }
    const [first, ...others] = group.paths;
    showFile(row, first, details, t, changes?.get(first), reveal, current, checkFile);
    if (!others.length) continue;
    const more = row.createEl('details', { cls: 'editable-screenshots-more-files' });
    const summary = disclosure(more);
    summary.createSpan({ text: originals ? t.moreOriginals(others.length) : t.moreEdits(others.length) });
    if (remedy) {
      remedy.id = 'remedy-' + crypto.randomUUID();
      summary.setAttr('aria-describedby', remedy.id);
    }
    for (const path of others) {
      const entry = more.createDiv({ cls: 'editable-screenshots-file-entry' });
      showFile(entry, path, details, t, changes?.get(path), reveal, current, checkFile);
    }
  }
  if (stills.size > 1) showChangedStills(list, stills, t, reveal);
}

function showFile(
  row: HTMLElement, path: string, details: BurnInDetails, t: Strings, affected: readonly string[] = [], reveal?: Reveal,
  current?: BurnInDetails['frames'] | null, checkFile?: CheckFile,
): void {
  if (affected.length) {
    showChangedRecord(row, path, affected, details, t, current ?? null, reveal, checkFile);
    return;
  }
  const label = (file: string) => {
    const frame = details.frames.get(file);
    if (!frame) return;
    const heading = row.createDiv({ cls: 'editable-screenshots-file-frame' });
    heading.createEl('bdi', { text: frame.name });
    if (current === undefined) heading.createSpan({ text: t.reviewFrames([frame.number], frame.total) });
  };
  const issue = details.issues.get(path);
  if (!issue) {
    label(path);
    const check = checkFile?.(path);
    if (check && 'open' in check) {
      const line = row.createDiv({ cls: 'editable-screenshots-problem-path' });
      const name = line.createEl('bdi', { text: path, attr: { id: 'preview-' + crypto.randomUUID() } });
      previewButton(line, check, t, name.id);
    } else row.createEl('bdi', { text: path });
    return;
  }
  for (const entry of recoveryPaths(path, issue, t)) {
    label(entry.path);
    const changed = issue.reason === 'changed' && entry.path === (issue.file ?? path);
    const positions = current === undefined ? undefined : framePositions(entry.path, details.frames, current, t);
    showProblemPath(row, entry.path, t, {
      role: entry.role, ...positions, reveal: changed ? reveal : undefined,
      check: changed && isScreenshotPath(entry.path) ? checkFile?.(entry.path) : undefined,
    });
  }
}

// Only offer an immediate review when the fresh inventory includes this exact image.
export function recoveryAdvice(t: Strings, reason: keyof Strings['recovery'], ready: boolean): string {
  if (ready && reason === 'changed') return t.reviewChangedNow;
  if (ready && reason === 'write') return t.reviewWriteNow;
  if (ready && reason === 'access') return t.reviewAccessNow;
  return t.recovery[reason];
}

// The next Review button counts the fresh scan only. A path from the previous
// result can disappear or be replaced, and a skipped edit is never an Original.
export function nextReviewSummary(result: Pick<BurnInResult, 'paths' | 'deferred'>, pending: readonly string[], t: Strings): string {
  const failed = new Set(result.paths.failed);
  const deferred = new Set(result.deferred);
  let unverified = 0;
  let returning = 0;
  for (const path of pending) {
    if (failed.has(path)) unverified++;
    else if (deferred.has(path)) returning++;
  }
  const other = pending.length - unverified - returning;
  if (!returning && !other) return '';
  return [t.nextReview, unverified ? t.nextUnverified(unverified) : '', returning ? t.nextDeferred(returning) : '',
    other ? t.nextOther(other) : ''].filter(Boolean).join(' · ');
}

// Keep the two units separate. The automatic scan can rediscover a failed Original or a skipped edit.
export function outstandingFiles(result: Pick<BurnInResult, 'paths' | 'deferred'> | null, scan: ClearOriginals | null) {
  const known = new Set([...(result?.paths.failed ?? []), ...(result?.deferred ?? [])]);
  const skipped = new Set(result?.paths.skipped);
  const pending = scan?.pendingPaths.filter((path) => !known.has(path)) ?? [];
  const unverified = scan?.unverifiedPaths.filter((path) => !skipped.has(path)) ?? [];
  return { pending, unverified, originals: known.size + pending.length, edits: skipped.size + unverified.length };
}

// A changed edit can describe several approved Originals. These are related counts, never additive.
export function changedEditImpact(result: Pick<BurnInResult, 'paths' | 'changedEdits'>, t: Strings) {
  const changed: string[] = [];
  const excluded: string[] = [];
  const affected = new Set<string>();
  for (const record of result.paths.skipped) {
    const images = result.changedEdits.get(record);
    if (!images) {
      excluded.push(record);
      continue;
    }
    changed.push(record);
    for (const path of images) affected.add(path);
  }
  const explanation = changed.length ? [
    t.changedImpact(changed.length, affected.size),
    excluded.length ? t.reviewExcluded(excluded.length) + '.' : '',
  ].filter(Boolean).join(' ') : '';
  return { changed, excluded, affected: affected.size, explanation };
}

// Once a file changes, no position from this scan can be presented as current.
export function reportLabels(t: Strings, historical: boolean): Strings {
  return historical ? { ...t, currentPosition: t.scanPosition, samePosition: t.scanAndApproval } : t;
}

/** The last operation is a snapshot. Rescanning replaces it with a fresh inventory. */
export function showBurnInPaths(
  container: HTMLElement, result: BurnInResult | null, scan: ClearOriginals | null, t: Strings, currentFolder: string,
  reveal?: Reveal, preview?: Preview | 'historical', rescanned: ReadonlySet<string> = new Set(), excluded: ReadonlySet<string> = new Set(),
): { id: string; summary: string } | null {
  container.empty();
  const historical = preview === 'historical';
  const labels = reportLabels(t, historical);
  const ready = new Set(scan?.pendingPaths);
  const inline = new Set<string>();
  const checkFile = (path: string) => historical ? undefined : fileCheck(path, ready, scan?.frames ?? null, currentFolder, t, preview);
  const section = (kind: string, label: string, paths: string[], details: BurnInDetails) => {
    if (!paths.length) return;
    const group = container.createEl('details', { cls: 'editable-screenshots-outcome-' + kind });
    group.open = kind !== 'burned' && (kind !== 'pending' || paths.length <= 3);
    const files = labelledFiles(group, group.createEl('summary', { text: label }));
    showFiles(files, paths, details, labels, {
      ready, changes: result?.changedEdits, originals: kind === 'failed', reveal, historical,
      inline: kind === 'failed' && !historical ? inline : undefined,
      current: kind === 'failed' || kind === 'changed' ? scan?.frames ?? null : undefined,
      checkFile: kind === 'failed' || kind === 'rescanned' || kind === 'returning-current' ? checkFile
        : kind === 'changed' ? (path) => ready.has(path) ? checkFile(path) : undefined : undefined,
    });
  };
  // A scan can discover additional edits after approval. Keep them out of the confirmed count.
  const { pending, unverified, originals, edits } = outstandingFiles(result, scan);
  let outstanding = null;
  if (result && (originals || edits)) {
    const { changed, excluded, affected, explanation } = changedEditImpact(result, t);
    const heading = t.stillToCheck(originals, edits);
    outstanding = { id: 'outstanding-' + crypto.randomUUID(), summary: [heading, explanation].filter(Boolean).join('. ') };
    const remaining = container.createDiv({ cls: 'editable-screenshots-outstanding', attr: { id: outstanding.id } });
    setIcon(remaining.createSpan({ cls: 'editable-screenshots-warning-icon', attr: { 'aria-hidden': 'true' } }), 'triangle-alert');
    const warning = remaining.createDiv();
    warning.createEl('strong', { text: heading });
    if (explanation) warning.createDiv({ cls: 'editable-screenshots-edit-impact', text: explanation });
    section('failed', t.burnFailed(result.failed), result.paths.failed, result);
    if (historical) {
      warning.createDiv({ text: t.keepPrivate });
    } else {
      const { steps, advice, previous } = resultVerification(result, scan, currentFolder, t, inline);
      if (!previous && !result.deferred.length) warning.createDiv({ text: t.keepPrivate + ' ' + (ready.size ? t.reviewReady(ready.size) : t.resolveBeforeRescan) });
      for (const text of steps) warning.createDiv({ cls: 'editable-screenshots-verify-target', text });
      if (advice) warning.createDiv({ text: advice });
      if (previous || result.deferred.length) warning.createDiv({ text: t.previousStop });
    }
    section('deferred', t.deferredFiles(result.deferred.length), result.deferred, result);
    section('changed', t.reviewChanged(changed.length, affected), changed, result);
    section('skipped', t.reviewExcluded(excluded.length), excluded, result);
  }
  if (scan && historical) {
    section('pending', t.historicalFiles(pending.length), pending, scan);
    section('skipped', t.reviewUnverified(unverified.length), unverified, scan);
  } else if (scan) {
    const retry = result ? new Set<string>() : rescannedPreviews(rescanned, scan, currentFolder);
    const returning = result ? new Set<string>() : returningOriginals(excluded, scan);
    const current = rescannedPreviews(returning, scan, currentFolder);
    const previous = [...returning].filter((path) => !current.has(path));
    // A previously failed preview can also have been deferred. Give it one row with a preview.
    for (const path of current) retry.delete(path);
    section('rescanned', t.previewAgain(retry.size), [...retry], scan);
    section('returning-current', t.currentIncludedAgain(current.size), [...current], scan);
    section('returning', t.includedAgain(previous.length), previous, scan);
    const other = pending.filter((path) => !retry.has(path) && !returning.has(path));
    section('pending', retry.size || returning.size ? t.reviewOther(other.length) : t.reviewPending(other.length), other, scan);
    section('skipped', t.reviewUnverified(unverified.length), unverified, scan);
  }
  if (result) section('burned', t.burnDone, result.paths.burned, result);
  return outstanding;
}
