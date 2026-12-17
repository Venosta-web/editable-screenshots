import { setIcon, setTooltip, type TFile } from 'obsidian';
import type { EmbedTarget } from './embeds';
import { editButtonPlace, embedActionsSelector, keepsEditButton } from './editButtonPlace';

/** A Screenshot found behind an embed, and the note it is embedded in. */
export interface EmbeddedScreenshot {
  file: TFile;
  /** Resolve the captured position only when the author actually opens the editor. */
  target?: () => EmbedTarget;
}

export interface EditButtonHost {
  enabled(): boolean;
  /** The Screenshot an embed shows, or null when the editor cannot open it. */
  screenshotFor(embed: HTMLElement): EmbeddedScreenshot | null;
  open(shot: EmbeddedScreenshot): void;
  label(): string;
}

/** Images smaller than this on either side get no Edit button: it would cover them. */
export const minimumSide = 48;

// Only embeds in a note's reading view or live preview; not in page previews or on Canvas.
const embedSelector = '.internal-embed.image-embed';
const viewSelector = '.markdown-reading-view, .markdown-source-view';
const excludedSelector = '.hover-popover, .canvas-node';

/**
 * The Edit button of one window: a single floating button laid over the top-right corner of the
 * embedded Screenshot under the pointer, beside Obsidian's own buttons there. It lives on the body,
 * outside the note's editor, so a click on it never reaches live preview.
 */
export class EditButton {
  private readonly button: HTMLButtonElement;
  private image: HTMLImageElement | null = null;
  private embed: Element | null = null;
  private shot: EmbeddedScreenshot | null = null;

  constructor(private readonly doc: Document, private readonly host: EditButtonHost) {
    this.button = doc.body.createEl('button', {
      cls: ['clickable-icon', 'editable-screenshots-edit-button'],
      attr: { type: 'button', 'aria-label': host.label() },
    });
    setIcon(this.button, 'pencil');
    this.button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    this.button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const { shot } = this;
      this.hide();
      if (shot) this.host.open(shot);
    });
    this.button.addEventListener('mouseleave', (event) => {
      if (!keepsEditButton(event.relatedTarget, this.image, this.embed)) this.hide();
    });
  }

  /** Follows the pointer: called for every `mouseover` in the window. */
  handleOver(event: MouseEvent): void {
    const target = event.target;
    if (target === this.button || this.button.contains(target as Node)) return;
    if (keepsEditButton(target, this.image, this.embed)) return;
    // Checked by tag name rather than instanceof, which misses an image of a popout window before Obsidian 1.16.
    const image = (target as Element | null)?.tagName === 'IMG' ? target as HTMLImageElement : null;
    const shot = image ? this.screenshotUnder(image) : null;
    if (!image || !shot) {
      this.hide();
      return;
    }
    this.show(image, shot);
  }

  hide(): void {
    this.image = null;
    this.embed = null;
    this.shot = null;
    this.button.removeClass('is-visible');
  }

  destroy(): void {
    this.button.remove();
  }

  private screenshotUnder(image: HTMLImageElement): EmbeddedScreenshot | null {
    if (!this.host.enabled()) return null;
    const embed = image.closest<HTMLElement>(embedSelector);
    if (!embed || !embed.closest(viewSelector) || embed.closest(excludedSelector)) return null;
    return this.host.screenshotFor(embed);
  }

  private show(image: HTMLImageElement, shot: EmbeddedScreenshot): void {
    const box = image.getBoundingClientRect();
    if (box.width < minimumSide || box.height < minimumSide) {
      this.hide();
      return;
    }
    this.image = image;
    this.embed = image.closest(embedSelector);
    this.shot = shot;
    setTooltip(this.button, this.host.label(), { placement: 'bottom' });
    // The button is fixed to the viewport, so it takes the corner of the picture, and of Obsidian's own
    // buttons on the embed, as drawn now.
    const actions = this.embed?.querySelector(embedActionsSelector)?.getBoundingClientRect() ?? null;
    const place = editButtonPlace(box, actions, this.doc.documentElement.clientWidth);
    this.button.style.setProperty('--editable-screenshots-top', `${place.top}px`);
    this.button.style.setProperty('--editable-screenshots-right', `${place.right}px`);
    this.button.addClass('is-visible');
  }
}
