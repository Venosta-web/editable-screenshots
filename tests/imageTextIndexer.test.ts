import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveLocalEdit } from '../src/editScope';
import { Embeds } from '../src/embeds';
import { fingerprintOf } from '../src/fingerprint';
import { imageTextSections, recognitionVersion, withImageText } from '../src/imageText';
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

const { recognize, extract, terminate } = vi.hoisted(() => ({
  recognize: vi.fn(async () => 'Fresh text'),
  extract: vi.fn(async () => '$ echo "Grüße!"\n   > output.txt'),
  terminate: vi.fn(async () => {}),
}));

// The Language store fetches through Obsidian; nothing here downloads.
vi.mock('obsidian', () => ({ requestUrl: async () => ({}) }));

vi.mock('../src/ocr/engine', () => ({
  OcrEngine: class {
    usesWindows = async () => true;
    recognize = recognize;
    extract = extract;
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
  const cleanupFailed = vi.fn();
  const indexing = vi.fn(() => true);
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
    indexing,
    onCleanupFailed: cleanupFailed,
    indexedFolders: () => ['notes'],
    secondLanguage: () => secondLanguage,
    appLanguage: () => 'en',
    areasOnly: () => areasOnly,
  });
  return {
    indexer,
    cleanupFailed,
    indexing,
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
  extract.mockClear();
  recognize.mockReset();
  recognize.mockResolvedValue('Fresh text');
  terminate.mockClear();
});

describe('Extracting a selection independently of indexing', () => {
  it('uses the selected pixels and language order with indexing off and leaves saved areas, files and notes alone', async () => {
    const saved = [{ x: 10, y: 30, w: 100, h: 30 }];
    const { indexer, indexing, storage, notes, contents, clock } = vaultWith(embed, saved, 'deu', true);
    indexing.mockReturnValue(false);
    indexer.cancel();
    const files = structuredClone(storage.files);
    const pixels = { width: 2, height: 1, data: new Uint8ClampedArray(8) };
    const { signal } = new AbortController();
    expect(await indexer.extract(pixels, signal)).toBe('$ echo "Grüße!"\n   > output.txt');
    expect(extract).toHaveBeenCalledExactlyOnceWith(pixels, ['deu', 'eng'], expect.any(Function), signal);
    expect(indexing).not.toHaveBeenCalled();
    expect(indexer.wasCancelled).toBe(true);
    expect(recognize).not.toHaveBeenCalled();
    expect(storage.files).toEqual(files);
    expect(notes.reads).toEqual([]);
    expect(contents()).toBe(embed);
    clock.advance(60_000);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('keeps the shared engine alive for pending extractions even after an indexing run finishes', async () => {
    const { indexer, clock } = vaultWith(embed);
    const pending = signal();
    extract.mockImplementationOnce(async () => { await pending.wait; return 'Review me'; });
    const read = indexer.extract({ width: 1, height: 1, data: new Uint8ClampedArray(4) }, new AbortController().signal);
    await indexer.update([note], () => {});
    expect(recognize).toHaveBeenCalledOnce();
    clock.advance(60_000);
    expect(terminate).not.toHaveBeenCalled();
    pending.release();
    expect(await read).toBe('Review me');
    clock.advance(60_000);
    expect(terminate).toHaveBeenCalledOnce();
  });
});

describe('Index embedded images', () => {
  it('offers only current recognized text to templates without indexing or changing the note', async () => {
    const markdown = section(await fingerprintOf(image), recognitionVersion);
    const { indexer, indexing, contents, replaceScreenshot, sync } = vaultWith(markdown);
    indexing.mockReturnValue(false);
    try {
      expect(await indexer.recognizedText(note, screenshot)).toBe('Saved text');
      expect(await indexer.recognizedText(plainNote, screenshot)).toBe('');
      expect(contents()).toBe(markdown);
      sync(markdown.replace('languages: eng', 'languages: eng areas: 1,2,3,4'));
      expect(await indexer.recognizedText(note, screenshot)).toBe('');
      sync(markdown);
      replaceScreenshot(fakeImage('redacted').buffer);
      expect(await indexer.recognizedText(note, screenshot)).toBe('');
      expect(contents()).toBe(markdown);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('reads only the new copy when a local Redaction splits two embeds on one line', async () => {
    const bytes = fakeImage('source').buffer;
    const fingerprint = await fingerprintOf(bytes);
    const resolve = (link: string) => link;
    const before = withImageText('![[image.png|120]] ![[image.png|240]]\n', resolve, () => ({
      fingerprint, languages: 'eng', areas: '', recognition: recognitionVersion, text: 'Saved text',
    }));
    const { indexer, store, notes, clock, contents, replaceScreenshot } = vaultWith(before);
    try {
      replaceScreenshot(bytes);
      const embeds = new Embeds(notes, (path) => store.isScreenshot(path));
      const { target } = embeds.atCursor(note, before, { line: 0, ch: 1 })!;
      const shot = (await store.load(screenshot)).frames[0]!;
      const state = emptyAnnotations();
      state.marks.push({ type: 'redact', fill: '#000000', x: 2, y: 1, w: 12, h: 12 });
      const edited = { frames: [{ shot, state }], interval: 1200 };
      const copy = await saveLocalEdit(store, notes, screenshot, edited, target, 'occurrence');
      const sections = () => imageTextSections(contents(), resolve);
      expect(sections().get(copy)).toMatchObject({ pending: true, text: '' });
      expect(sections().get(screenshot)?.text).toBe('Saved text');
      indexer.copyEmbedded(note, copy);
      clock.advance(3000);
      await settled(indexer);
      expect(sections().get(copy)?.text).toBe('Fresh text');
      expect(sections().get(screenshot)?.text).toBe('Saved text');
      expect(recognize).toHaveBeenCalledTimes(1);
    } finally {
      await indexer.destroy();
    }
  });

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
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, cleanedNotes: [], failed: 0 });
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
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, cleanedNotes: [], failed: 0 });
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
      expect(await indexer.update([note], () => {}, prepare)).toEqual({ changed: 1, cleanedNotes: [], failed: 0 });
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
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, cleanedNotes: [], failed: 0 });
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
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, cleanedNotes: [], failed: 0 });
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
    expect(await indexer.remove(async (paths) => paths.length === 1)).toBe(1);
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
      const removing = indexer.remove(async (paths) => paths.length === 1);
      finish.release();
      await updating;
      expect(await removing).toBe(1);
      expect(contents()).toBe(embed);
    } finally {
      await indexer.destroy();
    }
  });

  it('reconfirms a changed removal scope and preserves every note on decline', async () => {
    const { indexer, notes } = vaultWith(section('abcdef', recognitionVersion));
    const counts: number[] = [];
    expect(await indexer.remove(async (paths, changes) => {
      counts.push(paths.length);
      if (paths.length === 2) {
        expect(changes).toEqual({ added: [plainNote], excluded: [] });
        return false;
      }
      notes.note(plainNote, section('abcdef', recognitionVersion));
      return true;
    })).toBeNull();
    expect(counts).toEqual([1, 2]);
    expect(await indexer.notesWithImageText()).toHaveLength(2);
  });

  it('discards background recognition queued during a confirmed removal', async () => {
    const { indexer, clock, contents } = vaultWith(section('abcdef', recognitionVersion));
    const changed = await indexer.remove(async () => {
      indexer.noteChanged(note);
      clock.advance(4000);
      return true;
    });
    expect(changed).toBe(1);
    // A second queued operation observes the outcome after the pending job.
    expect(await indexer.remove(async () => false)).toBe(0);
    expect(contents()).toBe(embed);
    expect(recognize).not.toHaveBeenCalled();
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
  it('clears stale words immediately in all Embedding notes, then reads only for Indexed folders', async () => {
    const stale = section('deadbeef', recognitionVersion);
    const pending = embed + `\n<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->\n\n`;
    const { indexer, notes, contents, clock } = vaultWith(stale);
    notes.note('notes/links.md', 'See [[image.png]].\n').note('elsewhere/note.md', stale);
    try {
      await indexer.screenshotChanged(screenshot);
      clock.advance(2999);
      await settled(indexer);
      expect(contents()).toBe(pending);
      expect(notes.text('elsewhere/note.md')).toBe(pending);
      expect(recognize).not.toHaveBeenCalled();

      clock.advance(1);
      await settled(indexer);
      expect(contents()).toBe(section(await fingerprintOf(image), recognitionVersion, 'eng', 'Fresh text'));
      expect(notes.text('elsewhere/note.md')).toBe(pending);
      expect(notes.reads).not.toContain('notes/links.md');
      expect(recognize).toHaveBeenCalledTimes(1);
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

describe('Clearing stale Image text before OCR (ADR 0021)', () => {
  it('clears the archived copy too when indexing discovers the last required Text area was removed', async () => {
    const previous = section(await fingerprintOf(image), recognitionVersion);
    const { indexer, notes, contents } = vaultWith(previous, [], 'none', true);
    notes.note('archive/note.md', 'Keep this\n' + previous);
    try {
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, cleanedNotes: ['archive/note.md'], failed: 0 });
      expect(contents()).not.toContain('Saved text');
      expect(notes.text('archive/note.md')).toBe('Keep this\n' + embed);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('cannot revive a redacted value when the first read of the saved image fails', async () => {
    const raw = fakeImage('account');
    const initial = section(await fingerprintOf(raw.buffer), recognitionVersion, 'eng', 'employee-273');
    const { indexer, store, contents, replaceScreenshot, clock } = vaultWith('Written by the author\n' + initial);
    replaceScreenshot(raw.buffer);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { frames: [shot], interval } = await store.load(screenshot);
      const state = emptyAnnotations();
      state.marks.push({ type: 'redact', x: 1, y: 1, w: 30, h: 12, fill: '#000000' });
      await store.save(screenshot, { frames: [{ shot: shot!, state }], interval });
      recognize.mockRejectedValueOnce(new Error('Read interrupted'));
      await indexer.screenshotChanged(screenshot);
      expect(contents()).not.toContain('employee-273');
      clock.advance(3000);
      await settled(indexer);
      expect(recognize).toHaveBeenCalledOnce();
      expect(contents()).toContain('Written by the author');
      expect(contents()).toContain('image-text-pending');
      expect(contents()).not.toContain('employee-273');
    } finally {
      errors.mockRestore();
      await indexer.destroy();
    }
  });

  it('only retries a marker it just created when the image and a pending section sync together', async () => {
    const pending = embed + `\n<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->\n\n`;
    const { indexer, notes, contents, clock } = vaultWith(pending);
    notes.note('notes/second.md', section('deadbeef', recognitionVersion));
    try {
      await indexer.screenshotChanged(screenshot);
      clock.advance(3000);
      await settled(indexer);
      expect(contents()).toBe(pending);
      expect(notes.text('notes/second.md')).toContain('> Fresh text');
      expect(await indexer.notesToUpdate()).toEqual([note]);
    } finally {
      await indexer.destroy();
    }
  });

  it('clears stale words in other notes before reading a new embed', async () => {
    const { indexer, notes } = vaultWith(embed);
    notes.note('archive/note.md', section('deadbeef', recognitionVersion));
    let beforeOcr = '';
    try {
      const result = await indexer.update([note], () => {}, async () => { beforeOcr = notes.text('archive/note.md'); });
      expect(result).toEqual({ changed: 1, cleanedNotes: ['archive/note.md'], failed: 0 });
      expect(beforeOcr).toContain('image-text-pending');
    } finally {
      await indexer.destroy();
    }
  });

  it('clears the same Screenshot in two notes before a manual read begins and leaves other text alone', async () => {
    const stale = section('deadbeef', recognitionVersion);
    const other = section(await fingerprintOf(image), recognitionVersion, 'eng', 'Still current').replace('image.png', 'other.png');
    const { indexer, notes, storage, contents } = vaultWith('Authored text\n' + stale + other);
    storage.put('other.png', new Uint8Array(image));
    notes.note('notes/second.md', stale);
    const started = signal();
    const finish = signal();
    recognize.mockImplementationOnce(async () => {
      started.release();
      await finish.wait;
      return 'Updated';
    });
    const updating = indexer.update([note, 'notes/second.md'], () => {});
    try {
      await started.wait;
      expect(contents()).toMatch(/^Authored text\n/);
      expect(contents()).toContain(other);
      for (const path of [note, 'notes/second.md']) {
        expect(notes.text(path)).toContain('image-text-pending');
        expect(notes.text(path)).not.toContain('Saved text');
      }
      finish.release();
      expect(await updating).toEqual({ changed: 2, cleanedNotes: [], failed: 0 });
      expect(notes.text('notes/second.md')).toContain('> Updated');
      expect(contents()).toContain('> Updated');
      expect(recognize).toHaveBeenCalledTimes(1);
    } finally {
      finish.release();
      await updating;
      await indexer.destroy();
    }
  });

  it('leaves a narrowed area pending on failure, then recognises it on retry', async () => {
    const previous = section(await fingerprintOf(image), recognitionVersion - 1);
    const area = { x: 0, y: 1, w: 42, h: 12 };
    const { indexer, contents } = vaultWith(previous, [area]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    recognize.mockRejectedValueOnce(new Error('Engine failed'));
    try {
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, cleanedNotes: [], failed: 1 });
      expect(contents()).toBe(embed + `\n<!-- image-text-pending: ${recognitionVersion - 1} screenshot: image.png -->\n\n`);
      expect(await indexer.notesToUpdate()).toEqual([note]);
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, cleanedNotes: [], failed: 0 });
      expect(contents()).toContain('> Fresh text');
      expect(contents()).not.toContain('image-text-pending');
      expect(recognize).toHaveBeenLastCalledWith(expect.anything(), ['eng'], expect.any(Function), [area]);
    } finally {
      errors.mockRestore();
      await indexer.destroy();
    }
  });

  it('cleans archived notes with indexing off without touching unrelated sections, embeds or prose', async () => {
    const stale = section('deadbeef', recognitionVersion);
    const other = section('beef', recognitionVersion, 'deu', 'Archive').replace('image.png', 'other.png');
    const { indexer, notes, storage, clock, indexing } = vaultWith(embed);
    storage.put('other.png', new Uint8Array(image));
    indexing.mockReturnValue(false);
    const preserved = other + 'A callout below\n\n> [!image-text] A manual callout\n> Keep me\n';
    notes.note('archive/note.md', (stale + preserved).replaceAll('\n', '\r\n'));
    try {
      await indexer.screenshotChanged(screenshot);
      clock.advance(3000);
      await settled(indexer);
      const expected = embed + `\n<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->\n\n` + preserved;
      expect(notes.text('archive/note.md')).toBe(expected.replaceAll('\n', '\r\n'));
      expect(notes.text(note)).toBe(embed);
      expect(recognize).not.toHaveBeenCalled();
    } finally {
      await indexer.destroy();
    }
  });

  it('reports an unwritable note while still cleaning the other notes', async () => {
    const stale = section('deadbeef', recognitionVersion);
    const { indexer, notes, contents, cleanupFailed } = vaultWith(stale);
    notes.note('archive/locked.md', stale);
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementation(async (path, change) => {
      if (path === 'archive/locked.md') throw new Error('Locked');
      return process(path, change);
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await indexer.screenshotChanged(screenshot);
      expect(contents()).not.toContain('Saved text');
      expect(cleanupFailed).toHaveBeenCalledWith('archive/locked.md');
    } finally {
      errors.mockRestore();
      await indexer.destroy();
    }
  });

  it('clears changed text despite an in-flight read and never publishes its superseded result', async () => {
    const { indexer, notes, contents, replaceScreenshot } = vaultWith(embed);
    const started = signal();
    const finish = signal();
    recognize.mockImplementationOnce(async () => {
      started.release();
      await finish.wait;
      return 'Superseded';
    });
    const updating = indexer.update([note], () => {});
    try {
      await started.wait;
      notes.note(note, section(await fingerprintOf(image), recognitionVersion));
      replaceScreenshot(new Uint8Array([9, 8, 7]).buffer);
      await indexer.screenshotChanged(screenshot);
      expect(contents()).toContain('image-text-pending');
      finish.release();
      await updating;
      expect(contents()).toContain('image-text-pending');
      expect(contents()).not.toContain('Superseded');
    } finally {
      finish.release();
      await updating;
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
      expect(await indexer.update([note], () => {})).toEqual({ changed: 1, cleanedNotes: [], failed: 0 });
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
      expect(await indexer.update([note], () => {})).toEqual({ changed: 0, cleanedNotes: [], failed: 0 });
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
