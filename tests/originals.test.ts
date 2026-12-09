import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataWriteOptions, ListedFiles, Stat } from 'obsidian';
import type { EditedFrame, ScreenshotFrames, Shot } from '../src/editor';
import { fingerprintOf } from '../src/fingerprint';
import { emptyAnnotations, serializeAnnotations, type Annotations } from '../src/marks';
import { deleteGrace, Originals, type OriginalsAdapter, type OriginalsHost } from '../src/originals';
import { readSequence, serializeSequence } from '../src/sequence';
import { defaultLineStyle } from '../src/lineStyle';
import { defaultStepStyle } from '../src/stepStyle';
import { demuxFrames } from '../src/webp';

vi.mock('obsidian', () => ({ getLanguage: () => 'en' }));

// A still WebP stands in for every rendered Frame, so the Frames' images are as big as it is.
const still = new Uint8Array(readFileSync(new URL('./fixtures/webp/red-lossless.webp', import.meta.url)));
const [stillFrame] = demuxFrames(still);
const size = { width: stillFrame!.width, height: stillFrame!.height };

vi.mock('../src/render', () => ({
  renderShot: vi.fn(async () => new TextEncoder().encode('rendered').buffer),
  burnPixelation: vi.fn(async () => new TextEncoder().encode('burned').buffer),
  reencode: vi.fn(async () => new TextEncoder().encode('reencoded').buffer),
  renderFrame: vi.fn(async () => still.slice().buffer),
}));

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const text = (data: ArrayBuffer | string | undefined) => (typeof data === 'string' ? data : new TextDecoder().decode(data));

// A vault's adapter in memory: files by path, folders as a set. Every change is logged in order.
class MemoryAdapter implements OriginalsAdapter {
  readonly files = new Map<string, ArrayBuffer | string>();
  readonly folders = new Set<string>();
  readonly log: string[] = [];
  readonly trashed: string[] = [];

  add(path: string, data: ArrayBuffer | string): void {
    this.files.set(path, data);
    for (let parent = path.slice(0, path.lastIndexOf('/')); parent; parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/')))) {
      this.folders.add(parent);
    }
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.folders.has(path);
  }

  async stat(path: string): Promise<Stat | null> {
    if (this.files.has(path)) return { type: 'file', ctime: 0, mtime: 0, size: 0 };
    return this.folders.has(path) ? { type: 'folder', ctime: 0, mtime: 0, size: 0 } : null;
  }

  async list(folder: string): Promise<ListedFiles> {
    const prefix = folder === '/' ? '' : `${folder}/`;
    const child = (path: string) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/');
    return { files: [...this.files.keys()].filter(child), folders: [...this.folders].filter(child) };
  }

  async read(path: string): Promise<string> {
    return text(this.need(path));
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    const data = this.need(path);
    return typeof data === 'string' ? bytes(data) : data;
  }

  async write(path: string, data: string, _options?: DataWriteOptions): Promise<void> {
    this.log.push(`write ${path}`);
    this.files.set(path, data);
  }

  async writeBinary(path: string, data: ArrayBuffer, _options?: DataWriteOptions): Promise<void> {
    this.log.push(`write ${path}`);
    this.files.set(path, data);
  }

  async mkdir(path: string): Promise<void> {
    this.folders.add(path);
  }

  async rename(from: string, to: string): Promise<void> {
    this.log.push(`rename ${from} ${to}`);
    if (this.files.has(from)) {
      this.files.set(to, this.need(from));
      this.files.delete(from);
      return;
    }
    for (const path of [...this.files.keys()].filter((path) => path.startsWith(`${from}/`))) {
      this.files.set(to + path.slice(from.length), this.need(path));
      this.files.delete(path);
    }
    for (const path of [...this.folders].filter((path) => path === from || path.startsWith(`${from}/`))) {
      this.folders.delete(path);
      this.folders.add(to + path.slice(from.length));
    }
  }

  async copy(from: string, to: string): Promise<void> {
    this.files.set(to, this.need(from));
  }

  async remove(path: string): Promise<void> {
    this.log.push(`remove ${path}`);
    this.files.delete(path);
  }

  async rmdir(path: string): Promise<void> {
    this.drop(path);
  }

  async trashLocal(path: string): Promise<void> {
    this.trashed.push(path);
    this.drop(path);
  }

  async trashSystem(path: string): Promise<boolean> {
    await this.trashLocal(path);
    return true;
  }

  private drop(path: string): void {
    this.files.delete(path);
    for (const file of [...this.files.keys()]) if (file.startsWith(`${path}/`)) this.files.delete(file);
    for (const folder of [...this.folders]) if (folder === path || folder.startsWith(`${path}/`)) this.folders.delete(folder);
  }

  private need(path: string): ArrayBuffer | string {
    const data = this.files.get(path);
    if (data === undefined) throw new Error(`ENOENT ${path}`);
    return data;
  }
}

let adapter: MemoryAdapter;
let host: OriginalsHost;
let originals: Originals;

beforeEach(() => {
  adapter = new MemoryAdapter();
  host = {
    adapter,
    configDir: '.obsidian',
    trashOption: () => 'system',
    folderName: () => '_originals',
    pixelation: () => 'reversible',
    stepStyle: () => defaultStepStyle,
    markColour: () => '#e33',
    markStyle: () => ({ font: 'sans-serif' }),
    readScreenshot: (path) => adapter.readBinary(path),
    writeScreenshot: (path, data) => adapter.writeBinary(path, data),
    renameScreenshot: (path, target) => adapter.rename(path, target),
    hasScreenshot: (path) => adapter.files.has(path),
    notice: vi.fn(),
  };
  originals = new Originals(host);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ ...size, close() {} })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const marked = (): Annotations => ({ ...emptyAnnotations(), marks: [{ type: 'highlight', x: 1, y: 1, w: 2, h: 2, ...defaultLineStyle }] });

function shot(fields: Partial<Shot> = {}): Shot {
  return {
    id: null, bytes: bytes('clear'), type: 'image/png', image: { ...size, close() {} },
    hasOriginal: false, state: emptyAnnotations(), burnedAreas: null, ...fields,
  };
}

function edited(...frames: EditedFrame[]): ScreenshotFrames<EditedFrame> {
  return { frames, interval: 2000 };
}

// A plain Screenshot saved with marks: its Original, its marks JSON with the Fingerprint, and the Screenshot.
async function plainScreenshot(path = 'notes/shot.png'): Promise<string> {
  const folder = path.includes('/') ? `${path.slice(0, path.lastIndexOf('/'))}/_originals` : '_originals';
  const name = path.slice(path.lastIndexOf('/') + 1);
  adapter.add(path, bytes('rendered'));
  adapter.add(`${folder}/${name}`, bytes('clear'));
  const fingerprint = await fingerprintOf(bytes('rendered'));
  adapter.add(`${folder}/${name.replace(/\.png$/, '.json')}`, serializeAnnotations(marked(), { fingerprint, burned: false }));
  return fingerprint;
}

describe('a plain Screenshot', () => {
  it('saves its Original first and its marks JSON with the Fingerprint last (ADR 0002)', async () => {
    adapter.add('notes/shot.png', bytes('clear'));
    await originals.of('notes/shot.png').save(edited({ shot: shot(), state: marked() }));
    expect(adapter.log).toEqual([
      'write notes/_originals/shot.png', 'write notes/shot.png', 'write notes/_originals/shot.json',
    ]);
    expect(text(adapter.files.get('notes/_originals/shot.png'))).toBe('clear');
    const check = await originals.of('notes/shot.png').check(await fingerprintOf(bytes('rendered')));
    expect(check).toEqual({ from: 'original', outsideEdit: false });
  });

  it('becomes its Original again when nothing is left to keep apart', async () => {
    await plainScreenshot();
    await originals.of('notes/shot.png').save(edited({ shot: shot({ hasOriginal: true }), state: emptyAnnotations() }));
    expect(text(adapter.files.get('notes/shot.png'))).toBe('clear');
    expect(adapter.folders.has('notes/_originals')).toBe(false);
    expect(await originals.of('notes/shot.png').exists()).toBe(false);
  });

  it('tells an Outside edit from an unchanged Screenshot, trusting marks without a Fingerprint', async () => {
    const fingerprint = await plainScreenshot();
    const handle = originals.of('notes/shot.png');
    expect(await handle.check(fingerprint)).toEqual({ from: 'original', outsideEdit: false });
    expect(await handle.check(await fingerprintOf(bytes('changed')))).toEqual({ from: 'original', outsideEdit: true });
    adapter.add('notes/_originals/shot.json', serializeAnnotations(marked()));
    expect(await handle.check(await fingerprintOf(bytes('changed')))).toEqual({ from: 'original', outsideEdit: false });
    expect(await originals.of('notes/other.png').check(fingerprint)).toBeNull();
  });

  it('loads from its Original, or from the Screenshot when it has none', async () => {
    await plainScreenshot();
    const [frame] = (await originals.of('notes/shot.png').load()).frames;
    expect(frame).toMatchObject({ id: null, hasOriginal: true, type: 'image/png' });
    expect(text(frame!.bytes)).toBe('clear');
    expect(frame!.state.marks).toHaveLength(1);
    adapter.add('new.png', bytes('new'));
    const [fresh] = (await originals.of('new.png').load()).frames;
    expect(fresh).toMatchObject({ hasOriginal: false });
    expect(text(fresh!.bytes)).toBe('new');
  });

  it('gives a highlight saved without a colour the user\'s mark colour', async () => {
    adapter.add('shot.png', bytes('rendered'));
    adapter.add('_originals/shot.png', bytes('clear'));
    adapter.add('_originals/shot.json', JSON.stringify({ crop: null, marks: [{ type: 'highlight', x: 1, y: 1, w: 2, h: 2 }] }));
    const [frame] = (await originals.of('shot.png').load()).frames;
    expect(frame!.state.marks[0]).toMatchObject({ type: 'highlight', colour: '#e33' });
  });

  it('reads no Text areas from marks an Outside edit has outdated', async () => {
    adapter.add('shot.png', bytes('rendered'));
    const fingerprint = await fingerprintOf(bytes('rendered'));
    const state = { ...emptyAnnotations(), textAreas: [{ type: 'text' as const, x: 1, y: 2, w: 3, h: 4 }] };
    adapter.add('_originals/shot.json', serializeAnnotations(state, { fingerprint, burned: false }));
    expect(await originals.of('shot.png').textAreas(fingerprint)).toEqual([[{ x: 1, y: 2, w: 3, h: 4 }]]);
    expect(await originals.of('shot.png').textAreas(await fingerprintOf(bytes('changed')))).toEqual([]);
  });

  it('moves its Original with a rename and leaves no empty folder behind', async () => {
    await plainScreenshot();
    await originals.of('notes/shot.png').moveTo('other/renamed.png');
    expect([...adapter.files.keys()].filter((path) => path.includes('_originals')).sort())
      .toEqual(['other/_originals/renamed.json', 'other/_originals/renamed.png']);
    expect(adapter.folders.has('notes/_originals')).toBe(false);
  });
});

describe('a Screenshot sequence', () => {
  async function makeSequence(): Promise<void> {
    adapter.add('notes/shot.png', bytes('clear'));
    await originals.of('notes/shot.png').save(edited({ shot: shot(), state: marked() }));
    const first = (await originals.of('notes/shot.png').load()).frames[0]!;
    await originals.of('notes/shot.png').save(edited(
      { shot: first, state: first.state },
      { shot: shot({ bytes: bytes('second') }), state: emptyAnnotations() },
    ));
  }

  it('is saved as a WebP with its Frames, and `sequence.json` written last', async () => {
    await makeSequence();
    expect(adapter.files.has('notes/shot.png')).toBe(false);
    expect(adapter.files.has('notes/shot.webp')).toBe(true);
    const frames = [...adapter.files.keys()].filter((path) => path.startsWith('notes/_originals/shot.frames/'));
    expect(frames).toHaveLength(3);
    // The plain Screenshot's own Original and marks moved in as a Frame.
    expect(adapter.files.has('notes/_originals/shot.png')).toBe(false);
    expect(adapter.files.has('notes/_originals/shot.json')).toBe(false);
    const writes = adapter.log.filter((entry) => entry.startsWith('write'));
    expect(writes.slice(-2)).toEqual(['write notes/shot.webp', 'write notes/_originals/shot.frames/sequence.json']);
    const handle = originals.of('notes/shot.webp');
    expect(await handle.isSequence()).toBe(true);
    const fingerprint = await fingerprintOf(await adapter.readBinary('notes/shot.webp'));
    expect(await handle.check(fingerprint)).toEqual({ from: 'frames', outsideEdit: false });
    expect(await handle.check(await fingerprintOf(bytes('flattened')))).toEqual({ from: 'frames', outsideEdit: true });
    const loaded = await handle.load();
    expect(loaded.frames.map((frame) => text(frame.bytes))).toEqual(['clear', 'second']);
  });

  it('becomes a plain Screenshot again when one Frame is left', async () => {
    await makeSequence();
    const [first] = (await originals.of('notes/shot.webp').load()).frames;
    await originals.of('notes/shot.webp').save(edited({ shot: first!, state: marked() }));
    expect(await originals.of('notes/shot.webp').isSequence()).toBe(false);
    expect(adapter.trashed).toContain('notes/_originals/shot.frames');
    expect(text(adapter.files.get('notes/_originals/shot.webp'))).toBe('reencoded');
  });

  it('moves its Frames with a rename', async () => {
    await makeSequence();
    await originals.of('notes/shot.webp').moveTo('notes/renamed.webp');
    expect(await originals.of('notes/renamed.webp').isSequence()).toBe(true);
    expect(adapter.folders.has('notes/_originals/shot.frames')).toBe(false);
  });

  it('goes to the trash whole', async () => {
    await makeSequence();
    await originals.of('notes/shot.webp').trash();
    expect(adapter.trashed).toContain('notes/_originals/shot.frames');
    expect(adapter.folders.has('notes/_originals')).toBe(false);
  });
});

describe('pairing by Fingerprint', () => {
  it('copies the Original to a Screenshot copy', async () => {
    await plainScreenshot();
    adapter.add('notes/copy.png', bytes('rendered'));
    await originals.pair('notes/copy.png');
    expect(adapter.files.has('notes/_originals/copy.png')).toBe(true);
    expect(adapter.files.has('notes/_originals/shot.png')).toBe(true);
  });

  it('moves the Original of a Screenshot renamed outside Obsidian', async () => {
    await plainScreenshot();
    await adapter.rename('notes/shot.png', 'elsewhere/new.png');
    await originals.pair('elsewhere/new.png');
    expect(adapter.files.has('elsewhere/_originals/new.json')).toBe(true);
    expect(adapter.files.has('notes/_originals/shot.json')).toBe(false);
  });
});

describe('the Original of a deleted Screenshot', () => {
  it('follows the Screenshot when it reappears under another name', async () => {
    vi.useFakeTimers();
    await plainScreenshot();
    const renamed = adapter.files.get('notes/shot.png')!;
    adapter.files.delete('notes/shot.png');
    await originals.hold('notes/shot.png');
    adapter.add('notes/renamed.png', renamed);
    await originals.created('notes/renamed.png');
    expect(adapter.files.has('notes/_originals/renamed.json')).toBe(true);
    await vi.advanceTimersByTimeAsync(deleteGrace + 1);
    expect(adapter.trashed).toEqual([]);
  });

  it('goes to the trash when the Screenshot does not come back', async () => {
    vi.useFakeTimers();
    await plainScreenshot();
    adapter.files.delete('notes/shot.png');
    await originals.hold('notes/shot.png');
    await vi.advanceTimersByTimeAsync(deleteGrace + 1);
    expect(adapter.trashed.sort()).toEqual(['notes/_originals/shot.json', 'notes/_originals/shot.png']);
  });

  it('stays when the Screenshot is back under the same name', async () => {
    vi.useFakeTimers();
    await plainScreenshot();
    await originals.hold('notes/shot.png');
    await vi.advanceTimersByTimeAsync(deleteGrace + 1);
    expect(adapter.trashed).toEqual([]);
  });
});

describe('every Original in the vault', () => {
  it('lists the plain Originals and Frames whose pixelation is not burned in', async () => {
    const pixelated = { ...emptyAnnotations(), marks: [{ type: 'pixelate' as const, x: 0, y: 0, w: 4, h: 4 }] };
    adapter.add('a/_originals/one.png', bytes('clear'));
    adapter.add('a/_originals/one.json', serializeAnnotations(pixelated, { fingerprint: null, burned: false }));
    adapter.add('a/_originals/two.json', serializeAnnotations(pixelated, { fingerprint: null, burned: true }));
    adapter.add('b/_originals/seq.frames/f1.png', bytes('clear'));
    adapter.add('b/_originals/seq.frames/sequence.json', serializeSequence({
      interval: 2000, fingerprint: null,
      frames: [{ id: 'f1', original: 'f1.png', state: pixelated, burned: false }],
    }));
    adapter.add('.obsidian/_originals/skip.json', serializeAnnotations(pixelated));
    expect(await originals.findClear()).toEqual([{ marks: 'a/_originals/one.json' }, { record: 'b/_originals/seq.frames/sequence.json', frameId: 'f1' }]);
    expect(await originals.burnIn(await originals.findClear())).toEqual({ burned: 2, failed: false });
    expect(await originals.findClear()).toEqual([]);
    const record = readSequence(await adapter.read('b/_originals/seq.frames/sequence.json'));
    expect(record?.frames[0]?.burned).toBe(true);
  });

  it('moves into a newly named folder, Screenshot sequences whole, and counts conflicts', async () => {
    adapter.add('a/_originals/one.png', bytes('clear'));
    adapter.add('a/_originals/one.json', '{}');
    adapter.add('a/_originals/taken.png', bytes('clear'));
    adapter.add('a/kept/taken.png', bytes('other'));
    adapter.add('a/_originals/seq.frames/f1.png', bytes('clear'));
    adapter.add('a/_originals/seq.frames/f2.png', bytes('clear'));
    adapter.add('a/_originals/seq.frames/sequence.json', '{}');
    const folders = await originals.findFolders('_originals');
    expect(folders).toEqual(['a/_originals']);
    expect(await originals.moveFolders(folders, 'kept')).toEqual({ moved: 3, conflicts: 1, failed: false });
    expect(adapter.files.has('a/kept/seq.frames/sequence.json')).toBe(true);
    expect(adapter.files.has('a/kept/one.json')).toBe(true);
    expect(adapter.files.has('a/_originals/taken.png')).toBe(true);
  });
});
