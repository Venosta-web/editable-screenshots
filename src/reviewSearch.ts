import { ButtonComponent, TextComponent } from 'obsidian';
import { baseName } from './files';
import type { Strings } from './i18n';
import { previewOpened, type PreviewOutcome } from './pixelationPreview';
import { screenshotForOriginal } from './store/layout';

// Searching navigates the rendered inventory. It has no access to the batch or its write targets.
export interface ReviewFile {
  row: HTMLElement;
  path: string;
  alternatePath?: string;
  previous?: boolean;
  // Two previous Originals folders can refer to the same visible screenshot.
  key?: string;
}

export const searchThreshold = 10;

/** Leave a visible row in place. Round outward so fractional clipping is corrected in one scroll. */
export function reviewScrollDelta(top: number, bottom: number, height: number): number {
  const room = height - (bottom - top);
  if (top >= 1 && bottom <= height - 1) return 0;
  const gap = room >= 8 ? 4 : 0;
  if (top < gap || room < 0) return Math.floor(top - gap);
  return Math.max(0, Math.ceil(bottom - height + gap));
}

// Scope the shortcut to the review. Plain End and Ctrl/Cmd+End still belong
// to Find and the scrollable file list.
export function isSummaryShortcut(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing' | 'defaultPrevented'>): boolean {
  return event.key === 'End' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    && !event.isComposing && !event.defaultPrevented;
}

type SearchItem = Pick<ReviewFile, 'path' | 'alternatePath' | 'key' | 'previous'>;
const identity = (file: SearchItem) => file.key ?? file.path;

// This state lives for one confirmation only. It never supplies targets to the store.
export class ReviewNavigation {
  query = '';
  focusRescan = false;
  preferred?: string;
  readonly allFiles = new Map<string, SearchItem>();
  readonly outcomes = new Map<string, PreviewOutcome>();
  readonly failedRechecks = new Set<string>();
  readonly failedRetries = new Set<string>();
  readonly previews = new WeakMap<HTMLElement, { label: string; status: string; show: () => void }>();
  private readonly open = new Map<string, boolean>();
  private readonly disclosures = new Map<string, HTMLDetailsElement>();
  private inventory?: HTMLElement;
  private anchor?: { path: string; top: number };
  private scrollTop = 0;
  private skipped?: HTMLDetailsElement;
  private showSkipped = false;
  private resize?: ResizeObserver;

  constructor(readonly searchable: boolean) {}

  recordPreview(path: string, outcome: PreviewOutcome): PreviewOutcome {
    const prior = this.outcomes.get(path);
    // Returning to the saved crop does not undo a successful full-image visit.
    if (prior === 'full' && outcome === 'clipped') return prior;
    // An initial read failure needs only Retry. Show the exit route after
    // another failed read of the same file, even when Find has moved on.
    if (outcome === 'failed' && prior === 'failed') this.failedRetries.add(path);
    else this.failedRetries.delete(path);
    if (previewOpened(outcome)) this.failedRechecks.delete(path);
    else if (previewOpened(prior)) this.failedRechecks.add(path);
    this.outcomes.set(path, outcome);
    return outcome;
  }

  track(path: string, element: HTMLDetailsElement): void {
    element.open = this.open.get(path) ?? element.open;
    this.disclosures.set(path, element);
  }

  trackSkipped(element: HTMLDetailsElement): void {
    element.open = this.showSkipped;
    this.skipped = element;
  }

  capture(): void {
    if (!this.inventory) return;
    this.disconnect();
    const top = this.inventory.getBoundingClientRect().top;
    this.scrollTop = this.inventory.scrollTop;
    this.anchor = undefined;
    for (const [path, el] of this.disclosures) {
      this.open.set(path, el.open);
      if (!this.anchor && el.parentElement === this.inventory) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > top) this.anchor = { path, top: rect.top - top };
      }
    }
    this.disclosures.clear();
    this.showSkipped = !!this.skipped?.open;
    this.skipped = undefined;
    this.inventory = undefined;
  }

  disconnect(): void {
    this.resize?.disconnect();
    this.resize = undefined;
  }

  // Find can own focus outside the inventory. In that case the row receives
  // no focus event after the preview closes, even though its footer has grown.
  afterPreview(): void {
    const inventory = this.inventory;
    if (!inventory) return;
    inventory.win.requestAnimationFrame(() => {
      if (inventory.isConnected && inventory === this.inventory) this.revealMatch(true);
    });
  }

  attach(inventory: HTMLElement): void {
    this.inventory = inventory;
    // Keyboard focus can return after the preview has changed the height of
    // both the frame and the approval summary, without a new Find request.
    inventory.addEventListener('focusin', (event) => {
      const active = inventory.ownerDocument.activeElement;
      if (event.target !== active || !active?.hasClass('editable-screenshots-open-preview')
        || !active.closest('li')?.querySelector(':scope > .editable-screenshots-review-frame')) return;
      inventory.win.requestAnimationFrame(() => {
        if (inventory === this.inventory && inventory.ownerDocument.activeElement === active) this.revealMatch(true);
      });
    });
    const Observer = inventory.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    this.resize = new Observer(() => this.revealMatch(true));
    this.resize.observe(inventory);
  }

  // The skipped-files disclosure and window resizing can both shorten the list.
  // Scroll only the inventory and leave keyboard focus and the outer modal alone.
  private revealMatch(preserveVisible = false): void {
    const inventory = this.inventory;
    if (!inventory) return;
    // A temporary failure can enlarge the footer behind the preview. Wait for
    // focus to return before scrolling the list, especially on an in-place retry.
    if (preserveVisible && inventory.ownerDocument.querySelector('.editable-screenshots-preview')) return;
    const focus = inventory.ownerDocument.activeElement;
    const row = focus && inventory.contains(focus) && focus.hasClass('editable-screenshots-open-preview')
      ? focus.closest('li') : inventory.querySelector<HTMLElement>('.editable-screenshots-match');
    if (!row?.offsetHeight) return;
    if (focus && focus !== inventory && inventory.contains(focus) && !row.contains(focus)) return;
    const list = inventory.getBoundingClientRect();
    const heading = row.closest('.editable-screenshots-review-folder')?.querySelector('summary');
    const headerHeight = heading?.offsetHeight ?? 0;
    let rect = row.getBoundingClientRect();
    // Keep an already selected frame anchored when the footer changes. Don't
    // pan to show its neighbours at the expense of the reader's position.
    if (preserveVisible && row.querySelector(':scope > .editable-screenshots-preview-state:not(:empty)')) {
      const start = list.top + headerHeight;
      const delta = reviewScrollDelta(rect.top - start, rect.bottom - start, list.bottom - start);
      if (delta) inventory.scrollTop += delta;
      return;
    }
    // Keep a short sequence together instead of leaving just the next frame's top edge in view.
    // In a smaller viewport the selected frame alone still takes priority.
    if (row.querySelector(':scope > .editable-screenshots-review-frame')) {
      const sequence = row.closest('details');
      const frames = row.parentElement;
      for (const group of [sequence, frames]) {
        const bounds = group?.getBoundingClientRect();
        if (bounds && bounds.height + headerHeight + 8 <= list.height) {
          rect = bounds;
          break;
        }
      }
    }
    // Leave room for the focus outline when the row fits, even with fractional scaling.
    const gap = rect.height + headerHeight + 8 <= list.height ? 4 : 0;
    const top = list.top + headerHeight + gap;
    const bottom = list.bottom - gap;
    if (rect.top < top || rect.height > bottom - top) inventory.scrollTop += Math.floor(rect.top - top);
    else if (rect.bottom > bottom) inventory.scrollTop += Math.ceil(rect.bottom - bottom);
  }

  // An unresolved preview can be outside the current Find results or inside a closed sequence.
  // Keep the search and its active match intact so that cycling can resume where it left off.
  goToPreview(button: HTMLButtonElement, open?: () => void): void {
    if (!this.inventory?.contains(button)) return;
    expandParents(button, this.inventory);
    button.focus({ preventScroll: true });
    this.revealMatch();
    if (!open) return;
    // The footer shrinks on success. Its resize can scroll back to the Find match
    // while focus is still in the preview. Reveal the opener again on return.
    button.addEventListener('focus', () => {
      button.win.requestAnimationFrame(() => {
        if (button === button.ownerDocument.activeElement) this.revealMatch(true);
      });
    }, { once: true });
    open();
  }

  // The confirmation row must be back in the layout before the scroll position can be restored.
  restore(): void {
    const inventory = this.inventory;
    if (!inventory) return;
    const anchor = this.anchor && this.disclosures.get(this.anchor.path);
    inventory.scrollTop = anchor && this.anchor
      ? anchor.getBoundingClientRect().top - inventory.getBoundingClientRect().top - this.anchor.top
      : this.scrollTop;
    this.revealMatch();
  }
}

function expandParents(row: HTMLElement, inventory: HTMLElement): void {
  for (let parent = row.parentElement; parent && parent !== inventory; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.setAttr('open', '');
  }
}

// A still is listed by its Original and a sequence by the screenshot in the note.
// Both spellings jump to the same entry. Keep individual frame and record paths literal.
export function screenshotSearchPaths(folder: string, name: string, sequence: boolean) {
  const listed = folder + '/' + name;
  const screenshot = screenshotForOriginal(listed);
  return sequence ? { path: screenshot, alternatePath: listed } : { path: listed, alternatePath: screenshot };
}

export function matchingFiles<T extends SearchItem>(files: readonly T[], query: string): T[] {
  const term = query.trim().normalize().toLowerCase();
  if (!term) return [];
  const matches = (path: string) => path.normalize().toLowerCase().includes(term);
  if (!term.includes('/')) return files.filter(({ path }) => matches(baseName(path)));
  return files.filter(({ path, alternatePath }) => matches(path) || (alternatePath && matches(alternatePath)));
}

export function reviewMatches<T extends SearchItem>(
  files: readonly T[], deferred: readonly SearchItem[], query: string, preferred?: string,
) {
  const matches = matchingFiles(files, query);
  const index = preferred ? matches.findIndex((file) => identity(file) === preferred) : -1;
  const missing = index < 0 && (!matches.length || preferred)
    ? matchingFiles(deferred, query).find((file) => !matches.length || identity(file) === preferred)
    : undefined;
  return { matches, position: matches.length ? Math.max(index, 0) : -1, missing };
}

export function matchIndex(current: number, step: 1 | -1, count: number): number {
  return count ? (current + step + count) % count : -1;
}

// Two sequences can have the same screenshot path. Use the actual Originals
// folder in both labels so the highlighted match cannot be mistaken for the old one.
export function matchNotice(current: SearchItem | undefined, deferred: SearchItem | undefined, t: Strings): string {
  if (!current) {
    if (!deferred) return t.findTip;
    return deferred.previous === false ? t.findDeferredShot(identity(deferred)) : t.findDeferred(identity(deferred));
  }
  const unavailable = current.previous ? t.findUnavailable : '';
  if (!deferred) return unavailable ? unavailable + ' · ' + identity(current) : '';
  return [t.findCurrent(identity(current)), unavailable].filter(Boolean).join(' · ')
    + '\n' + t.findPreviousDeferred(identity(deferred));
}

export function addReviewSearch(
  inventory: HTMLElement, files: ReviewFile[], hint: HTMLElement, t: Strings, navigation: ReviewNavigation,
): HTMLDivElement {
  const included = new Set(files.map(identity));
  if (!navigation.allFiles.size) {
    for (const { path, alternatePath, key, previous } of files) navigation.allFiles.set(key ?? path, { path, alternatePath, key, previous });
  }
  const deferred = [...navigation.allFiles.values()].filter((file) => !included.has(identity(file)));
  const container = inventory.parentElement!;
  const bar = container.createDiv({ cls: 'editable-screenshots-find' });
  inventory.before(bar);
  const field = new TextComponent(bar).setPlaceholder(t.findReviewFile);
  const input = field.inputEl;
  input.type = 'search';
  input.setAttr('aria-label', t.findReviewFile);
  input.setAttr('aria-describedby', hint.id);
  input.spellcheck = false;
  const status = bar.createDiv({ attr: { role: 'status', 'aria-atomic': 'true' } });
  // Keep the search field's next tab stop next to it, before the match-cycling arrows.
  const preview = new ButtonComponent(bar).setButtonText(t.previewMatch);
  preview.buttonEl.addClass('editable-screenshots-preview-match');
  preview.buttonEl.remove();
  const tip = container.createDiv({ cls: 'editable-screenshots-find-tip', attr: { id: 'find-tip-' + crypto.randomUUID() } });
  inventory.before(tip);
  tip.hide();
  const previous = new ButtonComponent(bar).setIcon('chevron-up').setTooltip(t.findPrevious).setDisabled(true);
  const next = new ButtonComponent(bar).setIcon('chevron-down').setTooltip(t.findNext).setDisabled(true);
  previous.buttonEl.setAttr('aria-label', t.findPrevious);
  next.buttonEl.setAttr('aria-label', t.findNext);

  let matches: ReviewFile[] = [];
  let index = -1;
  let selected: HTMLElement | undefined;
  const show = (position: number, restoring = false, missing?: SearchItem) => {
    selected?.removeClass('editable-screenshots-match');
    status.empty();
    index = position;
    const file = matches[index];
    selected = file?.row;
    const message = matchNotice(file, missing, t);
    const described = !!input.value.trim() && !!message;
    tip.setText(message);
    tip.toggleClass('has-deferred-match', !!file && !!missing);
    tip.toggle(described);
    input.setAttr('aria-describedby', described ? hint.id + ' ' + tip.id : hint.id);
    const action = selected && navigation.previews.get(selected);
    if (action) {
      preview.buttonEl.setAttr('aria-label', t.previewMatch + ' · ' + action.label);
      preview.buttonEl.setAttr('aria-describedby', missing ? tip.id + ' ' + action.status : action.status);
      status.after(preview.buttonEl);
    } else preview.buttonEl.remove();
    if (!input.value.trim()) return;
    status.createSpan({ text: t.findCount(index + 1, matches.length) });
    status.createSpan({ cls: 'editable-screenshots-announcement', text: ' · ' + (message || file?.path || '') });
    if (!file) return;
    if (!missing) navigation.preferred = identity(file);
    file.row.addClass('editable-screenshots-match');
    if (restoring && !missing) return;
    expandParents(file.row, inventory);
    if (restoring) return;
    file.row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  };
  const search = (value: string, restoring = false) => {
    navigation.query = value;
    if (!restoring) navigation.preferred = undefined;
    const result = reviewMatches(files, deferred, value, navigation.preferred);
    matches = result.matches;
    previous.setDisabled(matches.length < 2);
    next.setDisabled(matches.length < 2);
    show(result.position, restoring, result.missing);
  };
  field.onChange((value) => search(value));
  preview.onClick(() => {
    if (preview.buttonEl.isConnected && selected) navigation.previews.get(selected)?.show();
  });
  if (navigation.query) {
    input.value = navigation.query;
    search(navigation.query, true);
  }
  navigation.attach(inventory);
  const jump = (step: 1 | -1) => {
    if (matches.length) show(matchIndex(index, step, matches.length));
  };
  previous.onClick(() => jump(-1));
  next.onClick(() => jump(1));
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    jump(event.shiftKey ? -1 : 1);
  });
  return bar;
}
