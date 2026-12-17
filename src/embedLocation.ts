import type { Editor, MarkdownPostProcessorContext } from 'obsidian';
import type { EmbedLocation } from './embeds';

const imageSelector = '.internal-embed.image-embed';

/** Keep the reading section, not a document-wide image index: both views can omit offscreen images. */
export class EmbedLocations {
  private readonly sections = new WeakMap<HTMLElement, MarkdownPostProcessorContext>();

  register(section: HTMLElement, context: MarkdownPostProcessorContext): void {
    this.sections.set(section, context);
  }

  locate(embed: HTMLElement, editor: Editor, note: string, matches: (link: string) => boolean): EmbedLocation | null {
    // Obsidian exposes the CodeMirror view on editor.cm, outside the cross-platform Editor type.
    const { cm } = editor as Editor & { cm?: { contentDOM: HTMLElement; posAtDOM(node: Node): number } };
    if (cm?.contentDOM.contains(embed)) return editor.offsetToPos(cm.posAtDOM(embed));

    for (let el: HTMLElement | null = embed; el; el = el.parentElement) {
      const context = this.sections.get(el);
      if (!context || context.sourcePath !== note) continue;
      const section = context.getSectionInfo(el);
      if (!section) continue;
      const images = Array.from(el.querySelectorAll(imageSelector))
        .filter((image) => matches(image.getAttribute('src') ?? ''));
      return { lineStart: section.lineStart, lineEnd: section.lineEnd, index: images.indexOf(embed), count: images.length };
    }
    return null;
  }
}
