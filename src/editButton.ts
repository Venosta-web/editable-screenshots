import { setIcon, setTooltip, type TFile } from 'obsidian';

/** A Screenshot found behind an embed, and the note it is embedded in. */
export interface EmbeddedScreenshot {
  file: TFile;
  notePath: string;
}

export interface EditButtonHost {
  enabled(): boolean;
  /** The Screenshot an embed shows, or null when the editor cannot open it. */
  screenshotFor(embed: Element): EmbeddedScreenshot | null;
  open(shot: EmbeddedScreenshot): void;
  label(): string;
}

/** Images smaller than this on either side get no Edit button: it would cover them. */
export const minimumSide = 48;

const buttonSide = 24;
/** Distance from the picture's corner, or from Obsidian's own image buttons. */
const inset = 6;
const gap = 4;

// Only embeds in a note's reading view or live preview; not in page previews or on Canvas.
const embedSelector = '.internal-embed.image-embed';
const viewSelector = '.markdown-reading-view, .markdown-source-view';
const excludedSelector = '.hover-popover, .canvas-node';

/**
 * The Edit button of one window: a single floating button laid over the top-right corner of the
 * embedded Screenshot under the pointer. It lives on the body, outside the note's editor, so a click
 * on it never reaches live preview.
 */
export class EditButton {
  private readonly button: HTMLButtonElement;
  private image: HTMLImageElement | null = null;
  private shot: EmbeddedScreenshot | null = null;

  constructor(private readonly doc: Document, private readonly host: EditButtonHost) {
    this.button = doc.body.createEl('button', { cls: ['clickable-icon', 'editable-screenshots-edit-button'] });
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
      if (event.relatedTarget !== this.image) this.hide();
    });
  }

  /** Follows the pointer: called for every `mouseover` in the window. */
  handleOver(event: MouseEvent): void {
    const target = event.target;
    if (target === this.button || this.button.contains(target as Node)) return;
    // Checked by tag name rather than instanceof, which misses an image of a popout window before Obsidian 1.16.
    const image = (target as Element | null)?.tagName === 'IMG' ? target as HTMLImageElement : null;
    if (image === this.image) return;
    const shot = image ? this.screenshotUnder(image) : null;
    if (!image || !shot) {
      this.hide();
      return;
    }
    this.show(image, shot);
  }

  hide(): void {
    this.image = null;
    this.shot = null;
    this.button.removeClass('is-visible');
  }

  destroy(): void {
    this.button.remove();
  }

  private screenshotUnder(image: HTMLImageElement): EmbeddedScreenshot | null {
    if (!this.host.enabled()) return null;
    const embed = image.closest(embedSelector);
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
    this.shot = shot;
    setTooltip(this.button, this.host.label(), { placement: 'bottom' });
    // The button is fixed to the viewport, so it takes the corner of the picture as drawn now. Live preview
    // keeps its own image buttons in that corner since Obsidian 1.13: the pen then lines up left of them.
    const width = this.doc.documentElement.clientWidth;
    const actions = image.closest(embedSelector)?.querySelector('.embed-actions')?.getBoundingClientRect();
    const [top, right] = actions && actions.width > 0
      ? [actions.top + (actions.height - buttonSide) / 2, width - actions.left + gap]
      : [box.top + inset, width - box.right + inset];
    this.button.style.setProperty('--editable-screenshots-top', `${top}px`);
    this.button.style.setProperty('--editable-screenshots-right', `${right}px`);
    this.button.addClass('is-visible');
  }
}
