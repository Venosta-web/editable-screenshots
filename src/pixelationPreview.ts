import { type App, ButtonComponent, Modal } from 'obsidian';
import type { Strings } from './i18n';
import { canvasOf, cropOf, fullCrop, pixelations, shotUnit, type Annotations, type Rect, type Size } from './marks';
import { drawComparison, drawShot, themeFont } from './render';
import { ReviewError } from './store/burnInDetails';
import type { BurnInReview, ClearOriginals, ScreenshotStore } from './store/store';

export type PreviewOutcome = 'opened' | 'clipped' | 'full' | 'changed' | 'failed';
export type PreviewDeferral = (path: string) => { action: string; screenshot: string; apply(): void } | undefined;
export type PreviewExit = { endReview: () => void; afterPreview: () => void; deferral: PreviewDeferral } | { rescan: HTMLButtonElement };

export function previewOpened(outcome?: PreviewOutcome): boolean {
  return outcome === 'opened' || outcome === 'clipped' || outcome === 'full';
}

// An unreadable file can be set aside. A confirmed change invalidates the whole review.
export function canDeferPreview(outcome?: PreviewOutcome): boolean {
  return outcome === 'failed' || previewOpened(outcome);
}

// Keep the saved crop in the annotations. The renderer uses its width for the
// pixelation block size, even when showing marks outside the saved screenshot.
export function previewView(state: Annotations, image: Size, full: boolean) {
  const crop = cropOf(state, image);
  const clipped = !!state.crop && pixelations(state).some((mark) => mark.x < crop.x || mark.y < crop.y
    || mark.x + mark.w > crop.x + crop.w || mark.y + mark.h > crop.y + crop.h);
  const showHidden = clipped && full;
  const outcome: PreviewOutcome = showHidden ? 'full' : clipped ? 'clipped' : 'opened';
  return { view: showHidden ? fullCrop(image) : canvasOf(state, image), showHidden, outcome };
}

// Keep the guide inside the crop so it never covers pixels being checked outside it.
function drawCropGuide(ctx: CanvasRenderingContext2D, { x, y, w, h }: Rect): void {
  const unit = shotUnit(ctx.canvas.width);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.lineWidth = 2 * unit;
  ctx.strokeStyle = '#ffffff';
  ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = '#000000';
  ctx.setLineDash([5 * unit, 5 * unit]);
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

export interface PreviewItem {
  path: string;
  label: string;
  returned: (outcome: PreviewOutcome) => void;
}

// Walk the confirmation in display order, wrapping once. A failed read can be
// retried, but a stale file can only be verified in a fresh review.
export function unopenedAfter(items: readonly PreviewItem[], path: string, outcomes: ReadonlyMap<string, PreviewOutcome>) {
  const start = items.findIndex((item) => item.path === path);
  if (start < 0) return [];
  return [...items.slice(start + 1), ...items.slice(0, start)].filter((item) => {
    const outcome = outcomes.get(item.path);
    return !outcome || outcome === 'failed';
  });
}

// Keep identities only. Revisiting a file always goes through the store and
// the same fingerprints as the first read, even when the filename is unchanged.
export class PreviewHistory {
  private readonly items: readonly PreviewItem[];
  private index = 0;
  private furthest = 0;

  constructor(first: PreviewItem, following: readonly PreviewItem[]) {
    this.items = [first, ...following];
  }

  get current(): PreviewItem { return this.items[this.index]!; }
  get previous(): PreviewItem | undefined { return this.items[this.index - 1]; }
  get next(): PreviewItem | undefined { return this.items[this.index + 1]; }

  continuation(outcome?: PreviewOutcome): PreviewItem | undefined {
    return outcome === 'failed' ? this.next : undefined;
  }

  position(t: Strings): string {
    return this.items.length > 1 ? t.historyPosition(this.index + 1, this.items.length) : '';
  }

  nextLabel(t: Strings): string {
    return !this.next || this.index < this.furthest ? t.forwardPreview : t.nextPreview(this.items.length - this.index - 1);
  }

  move(step: -1 | 1): boolean {
    if (!this.items[this.index + step]) return false;
    this.index += step;
    this.furthest = Math.max(this.furthest, this.index);
    return true;
  }
}

// A rejected edit format here also means the record no longer matches the one we read.
// Access, decoding and missing-file errors alone do not prove a change.
export function previewErrorOutcome(error: unknown): 'changed' | 'failed' {
  if (error instanceof ReviewError && ['changed', 'invalid', 'newer', 'unsupported'].includes(error.issue.reason)) {
    return 'changed';
  }
  return 'failed';
}

export function previewFailure(error: unknown, t: Strings, inReview: boolean): string {
  if (!(error instanceof ReviewError)) return inReview ? t.previewReadRetry : t.previewFailed;
  const reason = error.issue.reason;
  if (reason === 'changed') return inReview ? t.previewChangedReview : t.previewChanged;
  if (inReview && reason === 'access') return t.previewAccessRetry;
  if (inReview && reason === 'missingImage') return t.previewMissingRetry;
  return t.recovery[reason];
}

/** Keep the invoking review or report intact, including in a Settings pop-out. */
export class PixelationPreview extends Modal {
  private resize?: ResizeObserver;
  private outcome?: PreviewOutcome;
  private readonly history: PreviewHistory;

  constructor(app: App, private readonly store: ScreenshotStore, private readonly source: ClearOriginals | BurnInReview,
    item: PreviewItem, following: readonly PreviewItem[], private readonly t: Strings,
    private readonly returned: (item: PreviewItem, outcome: PreviewOutcome) => void,
    private readonly exit: PreviewExit, private readonly startFull = false) {
    super(app);
    this.history = new PreviewHistory(item, following);
  }

  override onOpen(): void {
    const { contentEl, t } = this;
    this.modalEl.addClass('editable-screenshots-preview');
    const hasHistory = !!this.history.next;
    this.modalEl.toggleClass('has-history', hasHistory);
    this.titleEl.setText(this.history.current.label);
    const toolbar = 'folders' in this.source ? contentEl.createDiv({ cls: 'editable-screenshots-preview-toolbar' }) : undefined;
    const position = hasHistory ? toolbar?.createEl('strong', {
      cls: 'editable-screenshots-history-position', text: this.history.position(t), attr: { role: 'status', 'aria-atomic': 'true' },
    }) : undefined;
    const missed = new Set<string>();
    const status = contentEl.createDiv({
      text: t.loading, cls: 'editable-screenshots-preview-message', attr: { role: 'status', id: 'preview-' + crypto.randomUUID() },
    });
    const changeView = new ButtonComponent(contentEl).setButtonText(t.showFullImage);
    changeView.buttonEl.addClass('editable-screenshots-change-view');
    changeView.buttonEl.setAttr('aria-describedby', status.id);
    changeView.buttonEl.hide();
    const area = contentEl.createDiv({ cls: 'editable-screenshots-preview-image' });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-preview-actions' });
    const zoom = new ButtonComponent(toolbar ?? actions).setButtonText(t.actualSize);
    zoom.buttonEl.hide();
    zoom.onClick(() => {
      const actual = area.classList.toggle('is-actual');
      zoom.setButtonText(actual ? t.fitPreview : t.actualSize);
      area.tabIndex = actual ? 0 : -1;
      if (actual) area.focus();
    });
    // Both report and confirmation recheck the file before exposing anything
    // beyond the crop. A full view never carries over to another file.
    const render = async (full: boolean) => {
      this.outcome = undefined;
      this.resize?.disconnect();
      area.empty();
      area.removeClass('is-actual');
      area.tabIndex = -1;
      zoom.buttonEl.hide();
      zoom.setButtonText(t.actualSize);
      status.setText(t.loading);
      changeView.setDisabled(true);
      await this.draw(area, status, zoom, full);
      if (!area.isConnected) return;
      const available = this.outcome === 'clipped' || this.outcome === 'full';
      changeView.setButtonText(this.outcome === 'full' ? t.showCrop : t.showFullImage);
      changeView.setDisabled(!available);
      changeView.buttonEl.toggle(available);
    };
    const allowSwitch = (back: ButtonComponent, load: (full: boolean) => Promise<void>) => {
      changeView.onClick(async () => {
        if (this.outcome !== 'clipped' && this.outcome !== 'full') return;
        back.buttonEl.focus({ preventScroll: true });
        await load(this.outcome === 'clipped');
        if (area.isConnected && !changeView.buttonEl.disabled && area.ownerDocument.activeElement === back.buttonEl) {
          changeView.buttonEl.focus();
        }
      });
    };
    if (!toolbar) {
      const back = new ButtonComponent(actions).setButtonText(t.backToReport).onClick(() => this.close());
      allowSwitch(back, render);
      void render(false);
      return;
    }
    // Keep this separate from Next. A pass can move from a frame to an unrelated still.
    const defer = new ButtonComponent(toolbar);
    defer.buttonEl.addClass('editable-screenshots-defer-preview');
    defer.buttonEl.hide();
    const currentDeferral = () => 'deferral' in this.exit && canDeferPreview(this.outcome)
      ? this.exit.deferral(this.history.current.path) : undefined;
    defer.onClick(() => {
      if (!area.isConnected || defer.buttonEl.disabled) return;
      const choice = currentDeferral();
      if (!choice) return;
      this.close();
      choice.apply();
    });
    defer.buttonEl.setAttr('aria-describedby', status.id);
    // Keep recovery beside the error and out of the Next button's click target.
    const recovery = contentEl.createDiv({ cls: 'editable-screenshots-preview-recovery' });
    status.after(recovery);
    const retry = new ButtonComponent(recovery).setButtonText(t.retryFile);
    retry.buttonEl.addClass('editable-screenshots-retry-preview');
    retry.buttonEl.setAttr('aria-describedby', status.id);
    retry.buttonEl.hide();
    const resume = hasHistory ? new ButtonComponent(recovery).setButtonText(t.continuePreview) : undefined;
    resume?.buttonEl.addClass('editable-screenshots-continue-preview');
    resume?.buttonEl.setAttr('aria-describedby', status.id);
    recovery.hide();
    const back = new ButtonComponent(actions).setButtonText(t.backToReview).onClick(() => this.close());
    back.buttonEl.addClass('editable-screenshots-back-review');
    const end = new ButtonComponent(actions).setButtonText(t.endReview);
    end.buttonEl.addClass('editable-screenshots-end-review');
    end.buttonEl.setAttr('aria-describedby', status.id);
    // A repeated Next click must never end the review and reset exclusions.
    if (hasHistory) status.after(end.buttonEl);
    end.buttonEl.hide();
    end.onClick(() => {
      if (this.outcome !== 'changed' || !area.isConnected || !('endReview' in this.exit)) return;
      this.close();
      this.exit.endReview();
    });
    const previous = new ButtonComponent(actions).setButtonText(t.previousPreview);
    previous.buttonEl.addClass('editable-screenshots-previous-preview');
    previous.buttonEl.toggle(hasHistory);
    const next = new ButtonComponent(actions).setButtonText(this.history.nextLabel(t));
    next.buttonEl.addClass('editable-screenshots-next-preview');
    next.buttonEl.toggle(hasHistory);
    this.titleEl.setAttr('aria-live', 'polite');
    // Keep using this review's original fingerprints, even after sync or permissions recover.
    const load = async (full = false, direction?: -1 | 1) => {
      const retrying = !direction && this.outcome === 'failed';
      if (retrying || direction) back.buttonEl.focus({ preventScroll: true });
      retry.setDisabled(true);
      resume?.setDisabled(true);
      previous.setDisabled(true);
      next.setDisabled(true);
      defer.setDisabled(true);
      defer.buttonEl.hide();
      toolbar.toggle(hasHistory);
      defer.buttonEl.removeAttribute('aria-label');
      await render(full);
      if (!area.isConnected) return;
      const choice = currentDeferral();
      const available = this.outcome === 'failed';
      toolbar.toggle(hasHistory || previewOpened(this.outcome));
      if (choice) {
        // One scoped action, beside Retry on failure and beside the image controls otherwise.
        (available ? recovery : toolbar).appendChild(defer.buttonEl);
        defer.setButtonText(choice.action).setDisabled(false);
        defer.buttonEl.setAttr('aria-label', choice.action + ' · ' + choice.screenshot);
        defer.buttonEl.show();
      }
      recovery.toggle(available);
      retry.buttonEl.toggle(available);
      retry.setDisabled(!available);
      const following = this.history.continuation(this.outcome);
      resume?.buttonEl.toggle(!!following);
      resume?.setDisabled(!following);
      if (following) resume?.buttonEl.setAttr('aria-label', t.continuePreview + ' · ' + following.label);
      else resume?.buttonEl.removeAttribute('aria-label');
      end.buttonEl.toggle(this.outcome === 'changed');
      const loaded = previewOpened(this.outcome);
      // Reaching the last item in a pass doesn't resolve earlier failed reads.
      if (available) missed.add(this.history.current.path);
      else missed.delete(this.history.current.path);
      if (loaded && missed.size) {
        status.createDiv({ cls: 'editable-screenshots-missed', text: t.previewFailures(missed.size) + '. ' + t.retryInReview });
      }
      status.toggleClass('is-unresolved', !loaded);
      const showStep = (button: ButtonComponent, item: PreviewItem | undefined, label: string, step: -1 | 1) => {
        // Keep both targets in place at the ends. A second click must never reverse direction.
        button.buttonEl.toggle(hasHistory && loaded);
        button.setButtonText(label);
        if (!loaded || !item) {
          button.buttonEl.removeAttribute('aria-label');
          return;
        }
        button.setDisabled(false);
        button.buttonEl.setAttr('aria-label', label + ' · ' + item.label);
        if (direction === step && area.ownerDocument.activeElement === back.buttonEl) button.buttonEl.focus();
      };
      showStep(previous, this.history.previous, t.previousPreview, -1);
      showStep(next, this.history.next, this.history.nextLabel(t), 1);
      const active = area.ownerDocument.activeElement;
      if (available && (active === back.buttonEl || active === this.modalEl || active === area.ownerDocument.body)) {
        retry.buttonEl.focus({ preventScroll: true });
      }
    };
    allowSwitch(back, load);
    const move = (step: -1 | 1, continuing = false) => {
      if (!area.isConnected) return;
      if (continuing ? !this.history.continuation(this.outcome) : !previewOpened(this.outcome)) return;
      if (!this.history.move(step)) return;
      this.titleEl.setText(this.history.current.label);
      position?.setText(this.history.position(t));
      void load(false, step);
    };
    previous.onClick(() => move(-1));
    next.onClick(() => move(1));
    // Leave the failed outcome on the original path until it actually opens.
    resume?.onClick(() => move(1, true));
    retry.onClick(() => {
      if (this.outcome === 'failed' && !retry.buttonEl.disabled && area.isConnected) void load();
    });
    void load(this.startFull);
  }

  private async draw(area: HTMLElement, status: HTMLElement, zoom: ButtonComponent, full: boolean): Promise<void> {
    try {
      const { image, state, firstStep, comparison, second } = await this.store.loadPixelationPreview(this.source, this.history.current.path);
      try {
        if (!area.isConnected) return;
        const first = previewView(state, image, full);
        const other = second && previewView(second.state, second.image, full);
        const { view } = first;
        const { showHidden, outcome } = first.outcome === 'opened' && other ? other : first;
        const canvas = createEl('canvas');
        const style = { font: themeFont(area.ownerDocument) };
        if (comparison && second) {
          drawComparison(canvas, [{ image, state, firstStep }, second], comparison, style, showHidden ? drawCropGuide : undefined);
        } else {
          canvas.width = view.w;
          canvas.height = view.h;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('No preview canvas');
          drawShot(ctx, image, state, style, { view, firstStep, showHidden });
          if (showHidden && state.crop) drawCropGuide(ctx, state.crop);
        }
        canvas.setAttribute('role', 'img');
        const mode = outcome === 'opened' ? '' : ' · ' + (showHidden ? this.t.fullImage : this.t.savedCrop);
        canvas.setAttribute('aria-label', this.history.current.label + mode);
        // Never display the raw image, even for one paint or if drawing the marks failed.
        area.appendChild(canvas);
        status.setText(showHidden ? this.t.previewFull : outcome === 'clipped' ? this.t.previewClipped : this.t.previewHint);
        const syncZoom = () => {
          zoom.buttonEl.toggle(area.classList.contains('is-actual') || canvas.clientWidth < canvas.width || canvas.clientHeight < canvas.height);
        };
        // The Settings pop-out has its own rendering cycle. Don't wait for the main window to paint.
        syncZoom();
        const Observer = area.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
        this.resize = new Observer(syncZoom);
        this.resize.observe(canvas);
        this.outcome = outcome;
      } finally {
        image.close();
        second?.image.close();
      }
    } catch (error) {
      if (!area.isConnected) return;
      this.outcome = previewErrorOutcome(error);
      area.empty();
      const inReview = 'folders' in this.source;
      status.setText(previewFailure(error, this.t, inReview));
      if (inReview && this.outcome === 'failed') status.createEl('strong', { text: ' ' + this.t.previewIncluded });
      if (inReview && this.outcome === 'changed' && this.source.deferred.length) status.append(' ' + this.t.cancelResets);
      if (error instanceof ReviewError && error.issue.file) {
        status.createEl('bdi', { cls: 'editable-screenshots-preview-file', text: error.issue.file });
      }
      zoom.buttonEl.hide();
    }
    // Count each rendered item immediately, including the last one. Closing a
    // slow preview detaches the area before the load can report an outcome.
    if (area.isConnected && this.outcome) this.returned(this.history.current, this.outcome);
  }

  override onClose(): void {
    this.resize?.disconnect();
    this.contentEl.empty();
    if ('afterPreview' in this.exit) this.exit.afterPreview();
    // A stale report has replaced the preview button that opened this dialog.
    if ('rescan' in this.exit && this.outcome === 'changed') {
      const { rescan } = this.exit;
      rescan.win.requestAnimationFrame(() => { if (rescan.isConnected) rescan.focus(); });
    }
  }
}
