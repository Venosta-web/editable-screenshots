// The notes port over Obsidian: its metadata cache for links and embeds, its vault and open editors for text.
import { MarkdownView, getLinkpath, type App } from 'obsidian';
import type { NoteEmbed, NotesPort } from './notes';
import { minimalChange } from './ocr/scope';

export class ObsidianNotes implements NotesPort {
  constructor(private readonly app: App) {}

  linkingTo(path: string): string[] {
    return Object.entries(this.app.metadataCache.resolvedLinks).filter(([, targets]) => targets[path]).map(([note]) => note);
  }

  embedsIn(note: string): NoteEmbed[] {
    return (this.app.metadataCache.getCache(note)?.embeds ?? []).map(({ link, original, position }) => ({
      link, original, line: position.start.line, ch: position.start.col,
    }));
  }

  resolve(link: string, from: string): string | null {
    return this.app.metadataCache.getFirstLinkpathDest(getLinkpath(link), from)?.path ?? null;
  }

  exists(path: string): boolean {
    return this.app.vault.getAbstractFileByPath(path) !== null;
  }

  markdownNotes(): string[] {
    return this.app.vault.getMarkdownFiles().map(({ path }) => path);
  }

  async read(note: string): Promise<string> {
    const file = this.app.vault.getFileByPath(note);
    if (!file) throw new Error(`No note at ${note}`);
    return this.app.vault.cachedRead(file);
  }

  private sourceView(note: string): MarkdownView | undefined {
    return this.app.workspace.getLeavesOfType('markdown').map((leaf) => leaf.view)
      .find((candidate): candidate is MarkdownView => candidate instanceof MarkdownView && candidate.file?.path === note
        && candidate.getMode() === 'source');
  }

  liveText(note: string): string | undefined {
    return this.sourceView(note)?.editor.getValue();
  }

  async process(note: string, change: (text: string) => string): Promise<boolean> {
    const view = this.sourceView(note);
    if (view) {
      const { editor } = view;
      const current = editor.getValue();
      const edit = minimalChange(current, change(current));
      if (!edit) return false;
      editor.replaceRange(edit.text, editor.offsetToPos(edit.start), editor.offsetToPos(edit.end));
      return true;
    }
    const file = this.app.vault.getFileByPath(note);
    if (!file) return false;
    let changed = false;
    await this.app.vault.process(file, (current) => {
      const updated = change(current);
      changed = updated !== current;
      return updated;
    });
    return changed;
  }
}
