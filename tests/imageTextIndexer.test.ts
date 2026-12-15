import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Embeds } from '../src/embeds';
import { fingerprintOf } from '../src/fingerprint';
import { recognitionVersion } from '../src/imageText';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations, serializeAnnotations, type Rect } from '../src/marks';
import { ImageTextIndexer, areasToRead } from '../src/ocr/indexer';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { muxAnimated } from '../src/webp';
import { FakeClock } from './support/fakeClock';
import { fakeImage, FakeRenderer } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const { recognize, terminate } = vi.hoisted(() => ({
  recognize: vi.fn(async () => 'Fresh text'),
  terminate: vi.fn(async () => {}),
}));

// The Language store fetches through Obsidian; nothing here downloads.
vi.mock('obsidian', () => ({ requestUrl: async () => ({}) }));

vi.mock('../src/ocr/engine', () => ({
  OcrEngine: class {
    usesWindows = async () => true;
    recognize = recognize;
    terminate = terminate;
  },
}));

const screenshot = 'image.png';
const note = 'notes/example.md';
const plainNote = 'notes/plain.md';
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

/**
 * A vault with the Screenshot `image.png`, the note `notes/example.md` with this text and a plain note beside it, read
 * through the real store and Embeds. `areas` are the Screenshot's Text areas, kept with its Original's marks.
 */
function vaultWith(markdown: string, areas: Rect[] | null = null, secondLanguage = 'none', areasOnly = false) {
  const storage = new MemoryStorage();
  storage.put(screenshot, new Uint8Array(image));
  if (areas) {
    const marks = { ...emptyAnnotations(), textAreas: areas.map((area) => ({ type: 'text' as const, ...area })) };
    storage.put('_originals/image.json', serializeAnnotations(marks));
  }
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const notes = new MemoryNotes(storage.files).note(note, markdown).note(plainNote, 'Plain note');
  const clock = new FakeClock();
  const indexer = new ImageTextIndexer({
    store,
    notes,
    embeds: new Embeds(notes, (path) => store.isScreenshot(path)),
    clock,
    indexing: () => true,
    indexedFolders: () => ['notes'],
    secondLanguage: () => secondLanguage,
    appLanguage: () => 'en',
    areasOnly: () => areasOnly,
  });
  return {
    indexer,
    notes,
    storage,
    store,
    clock,
    contents: () => notes.text(note),
    sync: (text: string) => { notes.note(note, text); },
    replaceScreenshot: (replacement: ArrayBuffer) => storage.put(screenshot, new Uint8Array(replacement)),
    /** Renames a Screenshot as Obsidian does, telling the indexer. */
    renameScreenshot: async (from: string, to: string) => {
      await storage.rename(from, to);
      indexer.screenshotRenamed(from, to);
    },
  };
}

/** Lets the work a timer started finish: the indexer's queue runs behind this update of a note with nothing to do. */
async function settled(indexer: ImageTextIndexer): Promise<void> {
  await indexer.update([plainNote], () => {});
}

beforeEach(() => {
  recognize.mockReset();
  recognize.mockResolvedValue('Fresh text');
  terminate.mockClear();
});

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
      await renameScreenshot('image.png', 'renamed.png');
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
  it('leaves the previous recognition version alone until an explicit refresh', async () => {
    const fingerprint = await fingerprintOf(image);
    const saved = section(fingerprint, recognitionVersion - 1);
    const { indexer, contents, clock } = vaultWith(saved);
    try {
      indexer.noteChanged(note);
      clock.advance(3000);
      await settled(indexer);
      expect(contents()).toBe(saved);
      expect(recognize).not.toHaveBeenCalled();
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(section(fingerprint, recognitionVersion, 'eng', 'Fresh text'));
    } finally {
      await indexer.destroy();
    }
  });

  it('leaves an older section alone when only the order of its languages differs', async () => {
    const markdown = section(await fingerprintOf(image), 2, 'eng+deu');
    const { indexer, contents, clock } = vaultWith(markdown, null, 'deu');
    try {
      indexer.noteChanged(note);
      clock.advance(3000);
      await settled(indexer);
      expect(contents()).toBe(markdown);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it.each([recognitionVersion, recognitionVersion + 1])('keeps recognition pending for version %s', async (minimum) => {
    const pending = embed + `\n<!-- image-text-pending: ${minimum} screenshot: image.png -->\n\n`;
    const { indexer, contents, clock } = vaultWith(minimum === recognitionVersion ? pending : section('deadbeef', minimum));
    try {
      indexer.noteChanged(note);
      clock.advance(3000);
      await settled(indexer);
      expect(contents()).toBe(pending);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });
});

describe('The indexer on the store and the notes port', () => {
  it('updates only the Embedding notes in Indexed folders of a changed Screenshot, once its author pauses', async () => {
    const stale = section('deadbeef', recognitionVersion);
    const { indexer, notes, contents, clock } = vaultWith(stale);
    notes.note('notes/links.md', 'See [[image.png]].\n').note('elsewhere/note.md', stale);
    try {
      indexer.screenshotChanged(screenshot);
      clock.advance(2999);
      await settled(indexer);
      expect(contents()).toBe(stale);

      clock.advance(1);
      await settled(indexer);
      expect(contents()).toBe(section(await fingerprintOf(image), recognitionVersion, 'eng', 'Fresh text'));
      expect(notes.text('elsewhere/note.md')).toBe(stale);
      expect(notes.reads).not.toContain('notes/links.md');
      expect(notes.reads).not.toContain('elsewhere/note.md');
    } finally {
      await indexer.destroy();
    }
  });

  it('reads a Screenshot sequence Frame by Frame, and drops the text of an animated image from elsewhere', async () => {
    const { indexer, notes, storage, store } = vaultWith(embed);
    storage.put('shot.webp', fakeImage('one'));
    const loaded = await store.load('shot.webp');
    const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');
    const frames = [...loaded.frames, two].map((shot) => ({ shot, state: emptyAnnotations() }));
    await store.save('shot.webp', { frames, interval: loaded.interval });
    storage.put('moving.webp', muxAnimated([fakeImage('x'), fakeImage('y')], { width: 40, height: 30 }, 500));
    const moving = section('deadbeef', recognitionVersion).replace('image.png', 'moving.webp');
    notes.note('notes/sequence.md', '![[shot.webp]]\n').note('notes/moving.md', moving);
    recognize.mockResolvedValueOnce('First').mockResolvedValueOnce('Second');
    try {
      await indexer.update(['notes/sequence.md', 'notes/moving.md'], () => {});
      expect(recognize).toHaveBeenCalledTimes(2);
      expect(notes.text('notes/sequence.md')).toContain('> First\n>\n> Second');
      // Not read: it is not a Screenshot (ADR 0014), so its old text goes, and indexing doesn't offer the note again.
      expect(notes.text('notes/moving.md')).toBe('![[moving.webp]]\n');
      expect(await indexer.notesToUpdate()).not.toContain('notes/moving.md');
    } finally {
      await indexer.destroy();
    }
  });

  it('carries Pending recognition forward when the Screenshot is renamed twice before the update', async () => {
    const markdown = embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`;
    const { indexer, contents, renameScreenshot, sync } = vaultWith(markdown);
    try {
      await renameScreenshot('image.png', 'middle.png');
      await renameScreenshot('middle.png', 'last.png');
      sync(markdown.replace('![[image.png]]', '![[last.png]]'));
      expect(await indexer.notesToUpdate()).toEqual([note]);
      await indexer.update([note], () => {});
      expect(contents()).toBe(markdown.replaceAll('image.png', 'last.png'));
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('lets Pending recognition stay with the old path once another Screenshot takes it', async () => {
    const markdown = embed + `\n<!-- image-text-pending: ${recognitionVersion + 1} screenshot: image.png -->\n\n`;
    const { indexer, contents, renameScreenshot, replaceScreenshot } = vaultWith(markdown);
    try {
      await renameScreenshot('image.png', 'renamed.png');
      replaceScreenshot(image);
      await indexer.update([note], () => {});
      expect(contents()).toBe(markdown);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('leaves a note alone when an edit keeps the Screenshots it embeds', async () => {
    const stale = section('deadbeef', recognitionVersion);
    const { indexer, contents, clock } = vaultWith(stale);
    try {
      indexer.learnEmbeds();
      indexer.noteChanged(note);
      clock.advance(3000);
      await settled(indexer);
      expect(contents()).toBe(stale);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('stops the OCR worker after a minute without reading, counted from the last read', async () => {
    const { indexer, clock, sync, replaceScreenshot } = vaultWith(section('deadbeef', recognitionVersion));
    try {
      await indexer.update([note], () => {});
      clock.advance(59_000);
      expect(terminate).not.toHaveBeenCalled();

      // Text read before is not read again, so only a changed Screenshot reads.
      replaceScreenshot(new Uint8Array([4, 5, 6]).buffer);
      sync(section('deadbeef', recognitionVersion));
      await indexer.update([note], () => {});
      expect(recognize).toHaveBeenCalledTimes(2);
      clock.advance(59_000);
      expect(terminate).not.toHaveBeenCalled();
      clock.advance(1000);
      expect(terminate).toHaveBeenCalledTimes(1);
    } finally {
      await indexer.destroy();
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
