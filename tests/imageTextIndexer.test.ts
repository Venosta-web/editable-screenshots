import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, TFile } from 'obsidian';
import { Embeds } from '../src/embeds';
import { fingerprintOf } from '../src/fingerprint';
import { recognitionVersion } from '../src/imageText';
import type { Rect } from '../src/marks';
import { ImageTextIndexer, areasToRead } from '../src/ocr/indexer';

const recognize = vi.hoisted(() => vi.fn(async () => 'Fresh text'));

vi.mock('obsidian', () => ({
  MarkdownView: class {},
  getLanguage: () => 'en',
  getLinkpath: (link: string) => link,
}));

vi.mock('../src/ocr/engine', () => ({
  OcrEngine: class {
    usesWindows = async () => true;
    recognize = recognize;
    terminate = async () => {};
  },
}));

const screenshot = { path: 'image.png', extension: 'png' } as TFile;
const note = { path: 'notes/example.md', extension: 'md' } as TFile;
const plainNote = { path: 'notes/plain.md', extension: 'md' } as TFile;
const embed = '![[image.png]]\n';
const image = new Uint8Array([1, 2, 3]).buffer;

function section(fingerprint: string, version: number | null, languages = 'eng', text = 'Saved text'): string {
  const versionLine = version === null ? '' : `> <!-- recognition: ${version} -->\n`;
  return embed + '\n> [!image-text]- Image text\n'
    + `> <!-- fingerprint: ${fingerprint} languages: ${languages} -->\n`
    + versionLine + `> ${text}\n\n`;
}

function signal() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

function vaultWith(markdown: string, areas: Rect[] | null = null, secondLanguage = 'none', areasOnly = false) {
  let contents = markdown;
  let bytes = image;
  const activeScreenshot = { ...screenshot };
  const vault = {
    cachedRead: async (file: TFile) => file === note ? contents : 'Plain note',
    getMarkdownFiles: () => [note],
    getFileByPath: (path: string) => path === activeScreenshot.path ? activeScreenshot : null,
    process: async (_note: TFile, change: (current: string) => string) => (contents = change(contents)),
    readBinary: async () => bytes,
  };
  const app = {
    vault,
    metadataCache: { getFirstLinkpathDest: vault.getFileByPath },
    workspace: { getLeavesOfType: () => [] },
  } as unknown as App;
  // The note embeds the Screenshot wherever it is now.
  const embeds = new Embeds({
    linkingTo: (path) => (path === activeScreenshot.path ? [note.path] : []),
    embedsIn: (path) => (path === note.path ? [{ link: activeScreenshot.path, offset: 0 }] : []),
    resolve: (link) => vault.getFileByPath(link)?.path ?? null,
  }, (path) => path === activeScreenshot.path);
  const indexer = new ImageTextIndexer({
    app,
    embeds,
    indexing: () => true,
    indexedFolders: () => ['notes'],
    secondLanguage: () => secondLanguage,
    isScreenshot: (file): file is TFile => file === activeScreenshot,
    mimeType: () => 'image/png',
    isSequence: async () => false,
    textAreas: async () => (areas ? [areas] : []),
    areasOnly: () => areasOnly,
  });
  return {
    indexer,
    contents: () => contents,
    sync: (markdown: string) => { contents = markdown; },
    replaceScreenshot: (replacement: ArrayBuffer) => { bytes = replacement; },
    renameScreenshot: (path: string) => {
      const oldPath = activeScreenshot.path;
      activeScreenshot.path = path;
      indexer.screenshotRenamed(activeScreenshot, oldPath);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  recognize.mockReset();
  recognize.mockResolvedValue('Fresh text');
});

afterEach(() => vi.unstubAllGlobals());

describe('Index embedded images', () => {
  it('refreshes an older German section on request and records the languages in the new order', async () => {
    const fingerprint = await fingerprintOf(image);
    const { indexer, contents } = vaultWith(section(fingerprint, 2, 'eng+deu'), null, 'deu');
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(section(fingerprint, recognitionVersion, 'deu+eng', 'Fresh text'));
    } finally {
      await indexer.destroy();
    }
  });

  it('offers to refresh an unversioned section and then skips the unchanged current section', async () => {
    const fingerprint = await fingerprintOf(image);
    const { indexer, contents } = vaultWith(section(fingerprint, null));
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(section(fingerprint, recognitionVersion, 'eng', 'Fresh text'));
      expect(await indexer.notesToUpdate()).toEqual([]);
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, failed: 0 });
      expect(recognize).toHaveBeenCalledTimes(1);
    } finally {
      await indexer.destroy();
    }
  });

  it('preserves a newer section with matching pixels even if the configured languages differ', async () => {
    const markdown = section(await fingerprintOf(image), recognitionVersion + 1, 'eng+deu');
    const { indexer, contents } = vaultWith(markdown);
    try {
      expect(await indexer.notesToUpdate()).toEqual([]);
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, failed: 0 });
      expect(contents()).toBe(markdown);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('clears stale words but retains the minimum recognition version for a changed Screenshot', async () => {
    const markdown = section('deadbeef', recognitionVersion + 1);
    const { indexer, contents } = vaultWith(markdown);
    const prepare = vi.fn(async () => { throw new Error('Language data is unavailable'); });
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      expect(await indexer.update([note], () => {}, prepare)).toEqual({ changed: 1, failed: 0 });
      expect(contents()).toBe(embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`);
      expect(await indexer.notesToUpdate()).toEqual([]);
      expect(prepare).not.toHaveBeenCalled();
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('clears stale newer text when Text areas change without changing the pixels', async () => {
    const markdown = section(await fingerprintOf(image), recognitionVersion + 1);
    const { indexer, contents } = vaultWith(markdown, [{ x: 0, y: 0, w: 40, h: 40 }]);
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it.each([true, false])('rechecks a newer section synced during OCR (matching pixels: %s)', async (matches) => {
    const fingerprint = await fingerprintOf(image);
    const { indexer, contents, sync } = vaultWith(embed);
    const synced = section(matches ? fingerprint : 'deadbeef', recognitionVersion + 1);
    recognize.mockImplementationOnce(async () => {
      sync(synced);
      return 'Older device text';
    });
    try {
      const { changed } = await indexer.update([note], () => {});
      expect(changed).toBe(matches ? 0 : 1);
      expect(contents()).toBe(matches ? synced : embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`);
    } finally {
      await indexer.destroy();
    }
  });

  it('keeps a newer section when its updated Screenshot also syncs during OCR', async () => {
    const replacement = new Uint8Array([9, 8, 7]).buffer;
    const synced = section(await fingerprintOf(replacement), recognitionVersion + 1);
    const { indexer, contents, sync, replaceScreenshot } = vaultWith(embed);
    recognize.mockImplementationOnce(async () => {
      replaceScreenshot(replacement);
      sync(synced);
      return 'Older device text';
    });
    try {
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, failed: 0 });
      expect(contents()).toBe(synced);
    } finally {
      await indexer.destroy();
    }
  });

  it('offers to restore pending text on a compatible device and skips a completed empty read', async () => {
    const markdown = embed + `\n<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->\n\n`;
    const { indexer, contents } = vaultWith(markdown);
    recognize.mockResolvedValue('');
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, failed: 0 });
      expect(contents()).toContain(`<!-- recognition: ${recognitionVersion} -->`);
      expect(contents()).not.toContain('image-text-pending');
      expect(await indexer.notesToUpdate()).toEqual([]);
      expect(recognize).toHaveBeenCalledTimes(1);
    } finally {
      await indexer.destroy();
    }
  });

  it('removes pending recognition with the remove command', async () => {
    const markdown = embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`;
    const { indexer, contents } = vaultWith(markdown);
    const notes = await indexer.notesWithImageText();
    expect(notes).toEqual([note]);
    expect(await indexer.remove(notes)).toBe(1);
    expect(contents()).toBe(embed);
  });

  it('lets removal win when recognition is already running', async () => {
    const markdown = embed + `\n<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->\n\n`;
    const { indexer, contents } = vaultWith(markdown);
    const started = signal();
    const finish = signal();
    recognize.mockImplementationOnce(async () => {
      started.release();
      await finish.wait;
      return 'Fresh text';
    });
    try {
      const updating = indexer.update([note], () => {});
      await started.wait;
      const removing = indexer.remove([note]);
      finish.release();
      await updating;
      expect(await removing).toBe(1);
      expect(contents()).toBe(embed);
    } finally {
      await indexer.destroy();
    }
  });

  it('carries forward pending recognition when Obsidian renames the Screenshot', async () => {
    const markdown = embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`;
    const { indexer, contents, renameScreenshot, sync } = vaultWith(markdown);
    try {
      renameScreenshot('renamed.png');
      sync(markdown.replace('![[image.png]]', '![[renamed.png]]'));
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(markdown.replaceAll('image.png', 'renamed.png'));
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });
});

describe('Background indexing', () => {
  it('leaves an older section alone when only the order of its languages differs', async () => {
    vi.useFakeTimers();
    const markdown = section(await fingerprintOf(image), 2, 'eng+deu');
    const { indexer, contents } = vaultWith(markdown, null, 'deu');
    try {
      indexer.noteChanged(note);
      await vi.advanceTimersByTimeAsync(3000);
      // Wait behind the scheduled write using the same public queue.
      await indexer.update([plainNote], () => {});
      expect(contents()).toBe(markdown);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
      vi.useRealTimers();
    }
  });

  it.each([recognitionVersion, recognitionVersion + 1])('keeps recognition pending for version %s', async (minimum) => {
    vi.useFakeTimers();
    const pending = embed + `\n<!-- image-text-pending: ${minimum} screenshot: image.png -->\n\n`;
    const { indexer, contents } = vaultWith(minimum === recognitionVersion ? pending : section('deadbeef', minimum));
    try {
      indexer.noteChanged(note);
      await vi.advanceTimersByTimeAsync(3000);
      // Wait behind the scheduled write using the same public queue.
      await indexer.update([plainNote], () => {});
      expect(contents()).toBe(pending);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
      vi.useRealTimers();
    }
  });
});

describe('Text-area-only recognition (ADR 0018)', () => {
  const area = { x: 0, y: 0, w: 40, h: 40 };

  it('reads nothing of a Screenshot or Frame without Text areas, and leaves the rule alone when off', () => {
    expect(areasToRead([], false)).toEqual([]);
    expect(areasToRead([null, [area]], false)).toEqual([null, [area]]);
    expect(areasToRead([], true)).toBeNull();
    expect(areasToRead([null, null], true)).toBeNull();
    expect(areasToRead([null, [area]], true)).toEqual([[], [area]]);
  });

  it('removes the section of a Screenshot without Text areas on request, without reading it', async () => {
    const { indexer, contents } = vaultWith(section(await fingerprintOf(image), recognitionVersion), null, 'none', true);
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, failed: 0 });
      expect(contents()).toBe(embed);
      expect(await indexer.notesToUpdate()).toEqual([]);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('removes Pending recognition of a Screenshot without Text areas', async () => {
    const markdown = embed + `
<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->

`;
    const { indexer, contents } = vaultWith(markdown, null, 'none', true);
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(embed);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('offers nothing for an embed without Text areas and without a section', async () => {
    const { indexer, contents } = vaultWith(embed, null, 'none', true);
    try {
      expect(await indexer.notesToUpdate()).toEqual([]);
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, failed: 0 });
      expect(contents()).toBe(embed);
    } finally {
      await indexer.destroy();
    }
  });

  it('still reads a Screenshot within its Text areas', async () => {
    const { indexer, contents } = vaultWith(embed, [area], 'none', true);
    try {
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toContain('> Fresh text');
      expect(recognize).toHaveBeenCalledWith(expect.anything(), ['eng'], expect.any(Function), [area]);
    } finally {
      await indexer.destroy();
    }
  });
});
