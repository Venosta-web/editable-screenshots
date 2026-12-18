import { describe, expect, it } from 'vitest';
import { defaultLineStyle } from '../../src/lineStyle';
import { emptyAnnotations, type Mark } from '../../src/marks';
import { defaultStepStyle } from '../../src/stepStyle';
import { OriginalPairing } from '../../src/store/pairing';
import { ScreenshotStore } from '../../src/store/store';
import { FakeClock } from '../support/fakeClock';
import { FakeRenderer, fakeImage, readFake } from '../support/fakeRenderer';
import { MemoryStorage } from '../support/memoryStorage';

const grace = 5000;
const highlight: Mark = { type: 'highlight', x: 2, y: 2, w: 10, h: 8, ...defaultLineStyle };

/** A vault with the edited Screenshot `a.png`, and Original pairing listening to it. */
async function setup() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const clock = new FakeClock();
  const ownChanges = new Set<string>();
  const failures: string[] = [];
  const pairing = new OriginalPairing({
    store, clock, grace, isOwnChange: (path) => ownChanges.has(path), onMoveFailed: (path) => failures.push(path),
  });
  storage.put('a.png', fakeImage('a'));
  const { frames, interval } = await store.load('a.png');
  await store.save('a.png', { frames: [{ shot: frames[0]!, state: { ...emptyAnnotations(), marks: [highlight] } }], interval });
  return { storage, store, clock, pairing, ownChanges, failures };
}

// What Obsidian sees of a rename it did not make: the file is simply somewhere else.
async function renameOutside(storage: MemoryStorage, from: string, to: string) {
  await storage.rename(from, to);
}

const originalOf = (storage: MemoryStorage, name: string) => storage.files.has(`_originals/${name}.png`) && storage.files.has(`_originals/${name}.json`);

describe('Original pairing', () => {
  it('follows an unedited, reviewed screenshot through internal and external moves, then trashes its records on deletion', async () => {
    const { storage, store, pairing, clock } = await setup();
    storage.put('plain.png', fakeImage('plain'));
    const status = { reviewedOn: '2000-01-01', outdated: true };
    await store.details.review('plain.png', status);
    await storage.rename('plain.png', 'renamed.png');
    pairing.renamed('plain.png', 'renamed.png');
    await pairing.idle();
    const data = await store.details.read('renamed.png');
    expect(data).toMatchObject(status);
    await store.details.capture('renamed.png', 'First', data.revision);
    // A replacement with no marks has no marks JSON to supply the new Fingerprint.
    const { still, interval } = await store.load('renamed.png');
    const shot = await store.frameFromBytes(fakeImage('changed').buffer, 'image/png');
    await store.save('renamed.png', { frames: [{ shot, state: emptyAnnotations() }], interval, replacement: still });
    await renameOutside(storage, 'renamed.png', 'outside.png');
    pairing.deleted('renamed.png');
    pairing.created('outside.png');
    await pairing.idle();
    expect(await store.details.read('outside.png')).toMatchObject({ ...status, versions: [{ name: 'First' }] });
    expect(await storage.exists('_originals/renamed.png.versions')).toBe(false);
    await storage.remove('outside.png');
    pairing.deleted('outside.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();
    expect(storage.trashed).toEqual(['_originals/outside.png.versions']);
  });

  it('follows a rename outside Obsidian reported as a delete, then a create', async () => {
    const { storage, pairing, clock } = await setup();
    await renameOutside(storage, 'a.png', 'b.png');

    pairing.deleted('a.png');
    pairing.created('b.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();

    expect(originalOf(storage, 'b')).toBe(true);
    expect(originalOf(storage, 'a')).toBe(false);
    expect(storage.trashed).toEqual([]);
  });

  it('follows the same rename reported as a create, then a delete', async () => {
    const { storage, pairing, clock } = await setup();
    await renameOutside(storage, 'a.png', 'b.png');

    pairing.created('b.png');
    pairing.deleted('a.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();

    expect(originalOf(storage, 'b')).toBe(true);
    expect(storage.trashed).toEqual([]);
  });

  it('keeps the Original when the Screenshot comes back under the same name, as after a Git checkout', async () => {
    const { storage, pairing, clock } = await setup();
    const bytes = storage.bytes('a.png');
    await storage.remove('a.png');

    pairing.deleted('a.png');
    await pairing.idle();
    storage.put('a.png', bytes);
    pairing.created('a.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();
    expect(originalOf(storage, 'a')).toBe(true);

    // Also when its create is never reported, only the file is back.
    await storage.remove('a.png');
    pairing.deleted('a.png');
    await pairing.idle();
    storage.put('a.png', bytes);
    clock.advance(grace);
    await pairing.idle();
    expect(originalOf(storage, 'a')).toBe(true);
    expect(storage.trashed).toEqual([]);
  });

  it('trashes the Original of a deleted Screenshot once the grace period is over, and not before', async () => {
    const { storage, pairing, clock } = await setup();
    await storage.remove('a.png');

    pairing.deleted('a.png');
    await pairing.idle();
    clock.advance(grace - 1);
    await pairing.idle();
    expect(originalOf(storage, 'a')).toBe(true);

    clock.advance(1);
    await pairing.idle();
    expect(storage.trashed).toEqual(['_originals/a.png', '_originals/a.json']);
    expect(await storage.exists('_originals')).toBe(false);
  });

  it('follows a rename inside Obsidian at once', async () => {
    const { storage, pairing } = await setup();
    await storage.mkdir('notes');
    await storage.rename('a.png', 'notes/b.png');

    pairing.renamed('a.png', 'notes/b.png');
    await pairing.idle();

    expect(storage.files.has('notes/_originals/b.png')).toBe(true);
    expect(storage.files.has('notes/_originals/b.json')).toBe(true);
    expect(await storage.exists('_originals')).toBe(false);
  });

  it('leaves alone what the store renames itself', async () => {
    const { storage, pairing, clock, ownChanges } = await setup();
    ownChanges.add('b.png').add('a.png');
    await storage.rename('a.png', 'b.png');

    pairing.renamed('a.png', 'b.png');
    pairing.deleted('a.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();

    expect(originalOf(storage, 'a')).toBe(true);
    expect(storage.trashed).toEqual([]);
  });

  it('does not give a new copy the source review if the source is deleted immediately afterwards', async () => {
    const { storage, store, pairing, ownChanges, clock } = await setup();
    await store.details.review('a.png', { outdated: true });
    await storage.copy('a.png', 'independent.png');
    ownChanges.add('independent.png');
    pairing.created('independent.png');
    ownChanges.clear();
    await storage.remove('a.png');
    pairing.deleted('a.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();
    expect(await store.details.read('independent.png')).toEqual({ format: 1, versions: [] });
    expect(storage.trashed).toContain('_originals/a.png.versions');
  });

  it('claims nothing for a copy while its source still exists, which opening it pairs instead', async () => {
    const { storage, store, pairing } = await setup();
    storage.put('b.png', storage.bytes('a.png'));

    pairing.created('b.png');
    await pairing.idle();
    expect(originalOf(storage, 'b')).toBe(false);

    expect(await store.open('b.png')).toEqual({ kind: 'ready' });
    expect(originalOf(storage, 'b')).toBe(true);
    expect(originalOf(storage, 'a')).toBe(true);
  });

  it('ignores Originals and Frames renamed or deleted inside an Originals folder', async () => {
    const { storage, pairing, clock } = await setup();
    const before = storage.snapshot();

    pairing.renamed('_originals/a.png', '_originals/c.png');
    pairing.deleted('_originals/a.png');
    pairing.created('_originals/a.png');
    await pairing.idle();
    clock.advance(grace);
    await pairing.idle();

    expect(storage.snapshot()).toEqual(before);
  });

  it('trashes nothing after it is disposed, and the held Original can still be paired by Fingerprint', async () => {
    const { storage, store, pairing, clock } = await setup();
    const bytes = storage.bytes('a.png');
    await storage.remove('a.png');

    pairing.deleted('a.png');
    await pairing.idle();
    pairing.dispose();
    clock.advance(grace);
    await pairing.idle();
    expect(storage.trashed).toEqual([]);

    storage.put('later.png', bytes);
    expect(await store.open('later.png')).toEqual({ kind: 'ready' });
    expect(readFake(storage.bytes('_originals/later.png')).tag).toBe('a');
    expect(originalOf(storage, 'a')).toBe(false);
  });

  it('reports an Original it could not move', async () => {
    const { storage, pairing, failures } = await setup();
    await storage.rename('a.png', 'b.png');
    storage.failOnce((operation) => operation === 'rename');

    pairing.renamed('a.png', 'b.png');
    await pairing.idle();

    expect(failures).toEqual(['b.png']);
  });
});
