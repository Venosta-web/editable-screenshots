// A Draft screenshot has a note and an insertion point, but no file until the author chooses Save.
import type { Editor, EditorPosition } from 'obsidian';
import { CaptionDestinationChanged, captionBlock, draftCaptionPrefix, validCaption, type Caption } from './caption';
import { parentPath, pastedExtensions, pastedImageBaseName, screenshotBaseName } from './files';
import { defaultInterval } from './sequence';
import type { EditedFrame, ScreenshotFrames, ScreenshotStore } from './store/store';

export class PasteDestinationChanged extends Error {}

type Paste = Pick<ClipboardEvent, 'defaultPrevented' | 'preventDefault' | 'stopPropagation'> & {
  clipboardData: { files: Iterable<Blob> } | null;
};

/** Leave ordinary paste to Obsidian. A paste on the Canvas always belongs to the open Screenshot. */
export function takePastedImage(event: Paste, action: 'ordinary' | 'draft' | 'frame') {
  if (event.defaultPrevented || action === 'ordinary') return null;
  const files = [...(event.clipboardData?.files ?? [])];
  if (action === 'draft' && files.length !== 1) return null;
  for (const blob of files) {
    const extension = pastedExtensions.get(blob.type);
    if (!extension) continue;
    event.preventDefault();
    if (action === 'frame') event.stopPropagation();
    return { blob, extension };
  }
  return null;
}

export interface Destination {
  editor: Pick<Editor, 'getValue' | 'getCursor' | 'transaction'>;
  /** The original editor is still editing the original note. */
  current(): boolean;
  availablePath(name: string): Promise<string>;
  ensureFolder(folder: string): Promise<void>;
  link(path: string): string;
}

type DraftStore = Pick<ScreenshotStore, 'frameFromBytes' | 'isScreenshot' | 'canCreateDraft' | 'saveDraft'>;

const samePosition = (a: EditorPosition, b: EditorPosition) => a.line === b.line && a.ch === b.ch;

export function draftScreenshot(blob: Blob, extension: string, noteTitle: string | null, store: DraftStore, target: Destination) {
  return {
    ...draftAttachment(extension, noteTitle, store, target),
    load: async (): Promise<ScreenshotFrames> => ({
      frames: [await store.frameFromBytes(await blob.arrayBuffer(), blob.type)], interval: defaultInterval,
    }),
  };
}

export function draftAttachment(extension: string, noteTitle: string | null, store: DraftStore, target: Destination,
  beforeWrite?: () => Promise<void>) {
  const { editor } = target;
  const markdown = editor.getValue();
  const from = { ...editor.getCursor('from') };
  const to = { ...editor.getCursor('to') };
  const base = noteTitle === null ? pastedImageBaseName(new Date()) : screenshotBaseName(noteTitle, markdown, from.line);

  function checkDestination(): void {
    if (!target.current() || editor.getValue() !== markdown
      || !samePosition(editor.getCursor('from'), from) || !samePosition(editor.getCursor('to'), to)) {
      throw new PasteDestinationChanged();
    }
  }

  return {
    name: `${base}.${extension}`,
    draft: true,
    captionPrefix: () => draftCaptionPrefix(markdown, from, to),
    save: async (edited: ScreenshotFrames<EditedFrame>, caption?: Caption): Promise<string> => {
      checkDestination();
      if (caption && (!validCaption(caption) || caption.prefix !== draftCaptionPrefix(markdown, from, to))) {
        throw new CaptionDestinationChanged();
      }
      const ext = !edited.comparison && edited.frames.length > 1 ? 'webp' : extension;
      let path = await target.availablePath(`${base}.${ext}`);
      if (!store.isScreenshot(path)) throw new Error('Cannot save a Screenshot in an Originals folder');
      const folder = parentPath(path);
      // Obsidian checks the attachment itself. The same stem with another extension may own the marks file.
      for (let n = 1; !(await store.canCreateDraft(path)); n++) {
        path = `${folder ? folder + '/' : ''}${base} ${n}.${ext}`;
      }
      checkDestination();
      if (folder) await target.ensureFolder(folder);
      checkDestination();
      await store.saveDraft(path, edited, () => {
        // A sync or tab change during the write must still be able to abort the save. Make insertion and
        // cursor placement one editor transaction, with no fallible work after it.
        checkDestination();
        const link = target.link(path);
        const embed = link.startsWith('!') ? link : '!' + link;
        const lines = caption ? captionBlock(caption, embed).lines : [embed, ''];
        const text = lines.join('\n');
        const cursor = { line: from.line + lines.length - 1, ch: caption?.prefix.length ?? 0 };
        editor.transaction({ changes: [{ from, to, text }], selection: { from: cursor } });
      }, beforeWrite);
      return path;
    },
  };
}
