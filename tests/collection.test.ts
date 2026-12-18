import { describe, expect, it, vi } from 'vitest';
import { ScreenshotCollection, searchCollection, type CollectionScope } from '../src/collection';
import { Embeds } from '../src/embeds';
import { isScreenshotPath } from '../src/files';
import { isInOriginalsFolder } from '../src/store/layout';
import type { ScreenshotStore } from '../src/store/store';
import { MemoryNotes } from './support/memoryNotes';

const active = 'Docs/Start.md';
const files = ['a.png', 'b.jpg', 'c.webp', 'Docs/deep/unused.png', 'Docs2/d.png', 'Docs/Private/a.png',
  'Docs/Private/c.frames/a.png', 'Docs/Start.md'];

function setup() {
  const notes = new MemoryNotes().file(...files)
    .note('Docs2/Elsewhere.md', '![[a.png]] ![[Docs2/d.png]] [[b.jpg]]')
    .note(active, '![[b.jpg]] ![[a.png|220]] ![[a.png]] ![[b.jpg]] ![[Docs/Private/a.png]] ![[missing.png]]')
    .note('Docs/deep/Intro.md', '![[c.webp]] ![[a.png]]');
  const isScreenshot = (path: string) => isScreenshotPath(path) && !isInOriginalsFolder(path, 'Private');
  const originalStatus = vi.fn<ScreenshotStore['originalStatus']>().mockResolvedValue('unedited');
  const source = vi.spyOn(notes, 'embedsIn');
  const liveText = vi.fn<() => string | undefined>();
  const collection = new ScreenshotCollection(Object.assign(notes, { liveText }), new Embeds(notes, isScreenshot),
    { isScreenshot, originalStatus }, 'Private');
  const scan = (scope: CollectionScope, note: string | null = active) =>
    collection.scan(files, note, scope, new AbortController().signal, vi.fn(), async () => {});
  return { scan, collection, source, liveText, originalStatus, notes };
}

describe('Screenshots collection', () => {
  it('keeps note order and repeated positions while counting all embeds across the vault', async () => {
    const { scan, notes, originalStatus } = setup();
    const rows = await scan('note');
    expect(rows).toMatchObject([
      { path: 'b.jpg', total: 2, notes: 1, locations: [{ note: active, occurrences: [{ ch: 0 }, { ch: 37 }] }] },
      { path: 'a.png', total: 4, notes: 3, locations: [{ note: active, occurrences: [{ ch: 11 }, { ch: 26 }] }] },
    ]);
    expect(originalStatus).toHaveBeenCalledTimes(2);
    expect(notes.reads).toEqual([]);
    expect(await scan('note', null)).toEqual([]);
  });

  it('uses the live active note without caching unsaved positions as vault metadata', async () => {
    const { scan, liveText } = setup();
    liveText.mockReturnValueOnce('`![[a.png]]`\n![alt](c.webp)');
    expect(await scan('note')).toMatchObject([{ path: 'c.webp', total: 2, notes: 2 }]);
    expect((await scan('note')).map(row => row.path)).toEqual(['b.jpg', 'a.png']);
  });

  it('includes files and note embeds in subfolders, excluding sibling prefixes and private files', async () => {
    const { scan } = setup();
    const folder = await scan('folder');
    expect(folder.map(row => row.path)).toEqual(['a.png', 'b.jpg', 'c.webp', 'Docs/deep/unused.png']);
    expect(searchCollection(folder, '  INTRO.md ')).toEqual(folder.filter(row => ['a.png', 'c.webp'].includes(row.path)));
    expect(searchCollection(folder, 'Docs2')).toEqual([]);
    const vault = await scan('vault', null);
    expect(vault).toHaveLength(5);
    expect(searchCollection(vault, 'DEEP/Un')).toMatchObject([{ total: 0, notes: 0, locations: [] }]);
    expect(await scan('folder', 'Root.md')).toEqual(vault);
  });

  it('reuses unchanged data and invalidates a note, finished image, marks, Original or Frame independently', async () => {
    const { scan, originalStatus, collection, notes, source } = setup();
    const before = await scan('vault');
    expect(await scan('vault')).toEqual(before);
    expect(source).toHaveBeenCalledTimes(3);
    expect(originalStatus).toHaveBeenCalledTimes(5);
    notes.note(active, '![[a.png]]');
    collection.invalidate(active);
    expect(await scan('note')).toMatchObject([{ path: 'a.png', total: 3 }]);
    expect(source).toHaveBeenCalledTimes(4);
    for (const [change, path] of [['b.jpg', 'b.jpg'], ['Private/a.json', 'a.png'],
      ['Private/b.jpg', 'b.jpg'], ['Private/c.frames/second.png', 'c.webp']] as const) {
      originalStatus.mockClear();
      collection.invalidate(change);
      await scan('vault');
      expect(originalStatus).toHaveBeenCalledExactlyOnceWith(path, expect.any(AbortSignal));
    }
    expect(source).toHaveBeenCalledTimes(4);
    collection.invalidate('Docs/a.png', true);
    await scan('vault');
    expect(source).toHaveBeenCalledTimes(7);
  });

  it('keeps failed checks separate from missing Originals and retries only the failed check', async () => {
    const { scan, originalStatus } = setup();
    originalStatus.mockRejectedValueOnce(new Error('Invalid sequence')).mockResolvedValueOnce('missing');
    expect(await scan('note')).toMatchObject([{ status: 'unknown' }, { status: 'missing' }]);
    expect(await scan('note')).toMatchObject([{ status: 'unedited' }, { status: 'missing' }]);
    expect(originalStatus).toHaveBeenCalledTimes(3);
  });

  it('stops between batches and never publishes partial results or caches a late read', async () => {
    const { collection, originalStatus, scan } = setup();
    const controller = new AbortController();
    const many = Array.from({ length: 300 }, (_, i) => `${i}.png`);
    originalStatus.mockImplementationOnce(async () => {
      controller.abort();
      return 'missing';
    });
    const progress = vi.fn();
    expect(await collection.scan([...files, ...many], active, 'vault', controller.signal, progress, async () => {})).toEqual([]);
    expect(originalStatus.mock.calls.length).toBeLessThanOrEqual(8);
    expect(progress).toHaveBeenCalledTimes(1);
    expect(await collection.scan(['0.png'], null, 'vault', new AbortController().signal, progress, async () => {}))
      .toContainEqual(expect.objectContaining({ path: '0.png', status: 'unedited' }));
    expect(await scan('note')).toHaveLength(2);
  });
})
