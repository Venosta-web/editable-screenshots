import { describe, expect, it, vi } from 'vitest';
import { ScreenshotCollection, searchCollection, type CollectionScope } from '../src/collection';
import { Embeds } from '../src/embeds';
import { isScreenshotPath } from '../src/files';
import { isInOriginalsFolder } from '../src/store/layout';
import type { ScreenshotStore } from '../src/store/store';
import { MemoryNotes } from './support/memoryNotes';

const active = 'Docs/Start.md';
const unedited = { status: 'unedited', outside: false, reversible: false, unchecked: false } as const;
const files = ['a.png', 'b.jpg', 'c.webp', 'Docs/deep/unused.png', 'Docs2/d.png', 'Docs/Private/a.png',
  'Docs/Private/c.frames/a.png', 'Docs/Start.md'];

function setup() {
  const notes = new MemoryNotes().file(...files)
    .note('Docs2/Elsewhere.md', '![[a.png]] ![[Docs2/d.png]] [[b.jpg]]')
    .note(active, '![[b.jpg]] ![[a.png|220]] ![[a.png]] ![[b.jpg]] ![[Docs/Private/a.png]] ![[missing.png]]')
    .note('Docs/deep/Intro.md', '![[c.webp]] ![[a.png]]');
  const isScreenshot = (path: string) => isScreenshotPath(path) && !isInOriginalsFolder(path, 'Private');
  const inspectForCollection = vi.fn<ScreenshotStore['inspectForCollection']>().mockResolvedValue(unedited);
  const source = vi.spyOn(notes, 'embedsIn');
  const liveText = vi.fn<() => string | undefined>();
  const collection = new ScreenshotCollection(Object.assign(notes, { liveText }), new Embeds(notes, isScreenshot),
    { isScreenshot, inspectForCollection }, 'Private', path => path === 'b.jpg' ? 100 : 200);
  const scan = (scope: CollectionScope, note: string | null = active) =>
    collection.scan(files, note, scope, new AbortController().signal, vi.fn(), async () => {});
  return { scan, collection, source, liveText, inspectForCollection, notes };
}

describe('Screenshots collection', () => {
  it('keeps note order and repeated positions while counting all embeds across the vault', async () => {
    const { scan, notes, inspectForCollection } = setup();
    const rows = await scan('note');
    expect(rows).toMatchObject([
      { path: 'b.jpg', total: 2, notes: 1, locations: [{ note: active, occurrences: [{ ch: 0 }, { ch: 37 }] }] },
      { path: 'a.png', total: 4, notes: 3, locations: [{ note: active, occurrences: [{ ch: 11 }, { ch: 26 }] }] },
    ]);
    expect(inspectForCollection).toHaveBeenCalledTimes(2);
    expect(notes.reads).toEqual([active]);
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
    const { scan, inspectForCollection, collection, notes, source } = setup();
    const before = await scan('vault');
    expect(await scan('vault')).toEqual(before);
    expect(source).toHaveBeenCalledTimes(3);
    expect(inspectForCollection).toHaveBeenCalledTimes(5);
    notes.note(active, '![[a.png]]');
    collection.invalidate(active);
    expect(await scan('note')).toMatchObject([{ path: 'a.png', total: 3 }]);
    expect(source).toHaveBeenCalledTimes(4);
    for (const [change, path] of [['b.jpg', 'b.jpg'], ['Private/a.json', 'a.png'],
      ['Private/b.jpg', 'b.jpg'], ['Private/c.frames/second.png', 'c.webp'],
      ['Private/b.jpg.versions/details.json', 'b.jpg']] as const) {
      inspectForCollection.mockClear();
      collection.invalidate(change);
      await scan('vault');
      expect(inspectForCollection).toHaveBeenCalledExactlyOnceWith(path, expect.any(AbortSignal));
    }
    expect(source).toHaveBeenCalledTimes(4);
    collection.invalidate('Docs/a.png', true);
    await scan('vault');
    expect(source).toHaveBeenCalledTimes(7);
  });

  it('keeps failed checks separate from missing Originals and retries only the failed check', async () => {
    const { scan, inspectForCollection } = setup();
    inspectForCollection.mockRejectedValueOnce(new Error('Invalid sequence')).mockResolvedValueOnce({ ...unedited, status: 'missing' });
    const first = await scan('note');
    expect(first).toMatchObject([{ status: 'unknown' }, { status: 'missing' }]);
    expect(searchCollection(first, '', 'unchecked')).toEqual([first[0]]);
    expect(await scan('note')).toMatchObject([{ status: 'unedited' }, { status: 'missing' }]);
    expect(inspectForCollection).toHaveBeenCalledTimes(3);
  });

  it('stops between batches and never publishes partial results or caches a late read', async () => {
    const { collection, inspectForCollection, scan } = setup();
    const controller = new AbortController();
    const many = Array.from({ length: 300 }, (_, i) => `${i}.png`);
    inspectForCollection.mockImplementationOnce(async () => {
      controller.abort();
      return { ...unedited, status: 'missing' };
    });
    const progress = vi.fn();
    expect(await collection.scan([...files, ...many], active, 'vault', controller.signal, progress, async () => {})).toEqual([]);
    expect(inspectForCollection.mock.calls.length).toBeLessThanOrEqual(8);
    expect(progress).toHaveBeenCalledTimes(1);
    expect(await collection.scan(['0.png'], null, 'vault', new AbortController().signal, progress, async () => {}))
      .toContainEqual(expect.objectContaining({ path: '0.png', status: 'unedited' }));
    expect(await scan('note')).toHaveLength(2);
  });

  it('filters overlapping findings with search, counting sharing by distinct notes', async () => {
    const { scan, inspectForCollection } = setup();
    inspectForCollection.mockResolvedValueOnce({ ...unedited, status: 'missing', outside: true, reversible: true });
    const rows = await scan('vault');
    for (const filter of ['outside', 'missing', 'reversible', 'shared'] as const) {
      expect(searchCollection(rows, 'start.md', filter)).toEqual([rows[0]]);
      expect(searchCollection(rows, 'b.jpg', filter)).toEqual([]);
    }
    expect(searchCollection(rows, '', 'unused')).toMatchObject([{ path: 'Docs/deep/unused.png' }]);
  });

  it('distinguishes manual review status from versions needing a separate check', async () => {
    const { scan, inspectForCollection } = setup();
    inspectForCollection.mockResolvedValueOnce({ ...unedited, outdated: true, reviewedOn: '2000-01-01', versionCount: 1 })
      .mockResolvedValueOnce({ ...unedited, reviewedOn: '1999-01-01', versionCount: 2, reviewVersions: 1 });
    const rows = await scan('note');
    expect(searchCollection(rows, '', 'outdated')).toEqual([rows[0]]);
    expect(searchCollection(rows, '', 'versions')).toEqual(rows);
    expect(searchCollection(rows, '', 'reviewVersions')).toEqual([rows[1]]);
    expect((await scan('note')).map(row => row.reviewedOn)).toEqual(['2000-01-01', '1999-01-01']);
  });

  it('uses a strict modification cutoff without changing an image or marking it outdated', async () => {
    const { scan, inspectForCollection } = setup();
    const rows = await scan('vault');
    const before = structuredClone(rows);
    expect(searchCollection(rows, '', 'older', 100)).toEqual([]);
    expect(searchCollection(rows, '', 'older', 200)).toMatchObject([{ path: 'b.jpg' }]);
    expect(rows).toEqual(before);
    expect(rows.every(item => !('outdated' in item))).toBe(true);
    expect(inspectForCollection).toHaveBeenCalledTimes(5);
  });

  it('finds pending markers only for embeds in scope, ignoring stale records and code examples', async () => {
    const { scan, collection, notes, liveText } = setup();
    const marker = '<!-- image-text-pending: 7 screenshot: a.png -->';
    const pending = '![[a.png]]\n\n' + marker;
    notes.note('Docs2/Elsewhere.md', pending + '\n<!-- image-text-pending: 7 screenshot: b.jpg -->');
    notes.note(active, '![[a.png]] ![[b.jpg]]\n```\n' + marker + '\n```\nUnrelated text\n' + marker);
    expect(searchCollection(await scan('folder'), '', 'pending')).toEqual([]);
    expect(searchCollection(await scan('vault'), '', 'pending')).toMatchObject([{ path: 'a.png' }]);
    expect(notes.reads).toHaveLength(3);
    liveText.mockReturnValueOnce(pending);
    expect(await scan('note')).toMatchObject([{ pending: true }]);
    notes.note('Docs2/Elsewhere.md', '![[a.png]]');
    collection.invalidate('Docs2/Elsewhere.md');
    expect(searchCollection(await scan('vault'), '', 'pending')).toEqual([]);
    expect(notes.reads).toHaveLength(4);
  });

  it('retries unavailable pending data without hiding other findings or rescanning saved images', async () => {
    const { notes, scan, inspectForCollection } = setup();
    vi.spyOn(notes, 'read').mockRejectedValueOnce(new Error('Note unavailable'));
    expect(searchCollection(await scan('note'), '', 'unchecked')).toHaveLength(2);
    expect(searchCollection(await scan('note'), '', 'unchecked')).toEqual([]);
    expect(inspectForCollection).toHaveBeenCalledTimes(2);
  });
});
