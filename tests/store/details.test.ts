import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultLineStyle } from '../../src/lineStyle';
import { emptyAnnotations } from '../../src/marks';
import { prepareGuide } from '../../src/portableExport';
import { defaultStepStyle } from '../../src/stepStyle';
import { DetailsChanged, VersionNameTaken, VersionNeedsReview } from '../../src/store/details';
import { ScreenshotStore } from '../../src/store/store';
import { FakeRenderer, fakeImage } from '../support/fakeRenderer';
import { MemoryStorage } from '../support/memoryStorage';

const path = 'Docs/form.png';
const folder = 'Docs/_originals/form.png.versions';
const file = folder + '/details.json';

function setup() {
  const storage = new MemoryStorage();
  storage.put(path, fakeImage('before'));
  const open = (originalsFolder = '_originals') => new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder, pixelation: 'reversible', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const store = open();
  return { storage, store, details: store.details, open };
}

describe('Author review records', () => {
  it('only writes a date and flag on request and clears them independently after reopening', async () => {
    const { storage, store, details, open } = setup();
    const initial = storage.snapshot();
    await store.inspectForCollection(path);
    await details.review(path, {});
    await expect(details.review(path, { reviewedOn: '2023-02-29' })).rejects.toThrow();
    expect(storage.snapshot()).toEqual(initial);
    const reviewedOn = '2000-02-29';
    await details.review(path, { reviewedOn });
    const before = storage.snapshot();
    const reopened = open();
    const row = await reopened.inspectForCollection(path);
    expect(row.reviewedOn).toBe(reviewedOn);
    expect(row.outdated).toBeUndefined();
    expect(storage.snapshot()).toEqual(before);
    await reopened.details.review(path, { reviewedOn, outdated: true }, (await details.read(path)).revision);
    await storage.rename(path, 'renamed.png');
    await reopened.moveOriginal(path, 'renamed.png');
    expect(await open().inspectForCollection('renamed.png')).toMatchObject({ reviewedOn, outdated: true });
    await details.review('renamed.png', { outdated: true }, (await details.read('renamed.png')).revision);
    expect((await details.read('renamed.png')).reviewedOn).toBeUndefined();
    await details.review('renamed.png', {}, (await details.read('renamed.png')).revision);
    expect((await details.read('renamed.png')).outdated).toBeUndefined();
    expect(await storage.exists(folder)).toBe(false);
  });

  it('rejects concurrent stale changes and refuses to replace unknown formats', async () => {
    const { storage, details, store } = setup();
    const first = details.review(path, { outdated: true });
    const stale = details.capture(path, 'Old status');
    await first;
    await expect(stale).rejects.toThrow(DetailsChanged);
    expect((await details.read(path)).versions).toEqual([]);
    storage.put(file, '{"format":2}');
    const before = storage.snapshot();
    await expect(details.review(path, {})).rejects.toThrow();
    expect((await store.inspectForCollection(path)).unchecked).toBe(true);
    expect(storage.snapshot()).toEqual(before);
  });
});

describe('Named versions', () => {
  it('keeps reviews and snapshots with their owner through sequence conversion and an Originals folder move', async () => {
    const { storage, store, details, open } = setup();
    const before = await storage.readScreenshot(path);
    await details.capture(path, 'Before');
    const { revision, versions } = await details.read(path);
    await details.review(path, { outdated: true }, revision);
    const { frames, interval } = await store.load(path);
    const next = await store.frameFromBytes(fakeImage('next').buffer, 'image/png');
    const saved = await store.save(path, {
      frames: [...frames, next].map(shot => ({ shot, state: shot.state })), interval,
    });
    expect(saved.path).toBe('Docs/form.webp');
    expect(await storage.exists(folder)).toBe(false);
    expect(await details.read(saved.path)).toMatchObject({ versions, outdated: true });
    await storage.copy(saved.path, 'Docs/another.webp');
    await store.open('Docs/another.webp');
    expect(await store.hasOriginal('Docs/another.webp')).toBe(true);
    expect(await details.read('Docs/another.webp')).toEqual({ format: 1, versions: [] });
    await store.moveOriginalsFolders('_originals', '.private');
    const moved = open('.private');
    expect(await moved.details.version(saved.path, versions[0]!.id)).toEqual(before);
    expect(await moved.inspectForCollection(saved.path)).toMatchObject({ outdated: true, versionCount: 1 });
  });

  it('leaves the current image untouched if the redaction warning cannot be saved', async () => {
    const { storage, store, details } = setup();
    await details.capture(path, 'First');
    const { frames, interval } = await store.load(path);
    const before = storage.snapshot();
    const state = emptyAnnotations();
    state.marks.push({ type: 'redact', x: 4, y: 4, w: 12, h: 6, fill: '#000000' });
    storage.failOnce((operation, path) => operation === 'write' && path === file);
    await expect(store.save(path, { frames: [{ shot: frames[0]!, state }], interval })).rejects.toThrow();
    expect(storage.snapshot()).toEqual(before);
  });

  it('saves only on request, preserves finished bytes through replacements and checks each older version separately', async () => {
    const { storage, store, details, open } = setup();
    const replace = async (label: string, redact = false) => {
      const { still, interval } = await store.load(path);
      const shot = await store.frameFromBytes(fakeImage(label).buffer, 'image/png');
      const state = emptyAnnotations();
      if (redact) state.marks.push({ type: 'redact', x: 4, y: 4, w: 12, h: 6, fill: '#000000' });
      return store.save(path, { frames: [{ shot, state }], interval, replacement: still });
    };
    await replace('first');
    await replace('second');
    expect(await storage.exists(folder)).toBe(false);
    const before = await storage.readScreenshot(path);
    await details.capture(path, ' Before ');
    await replace('third');
    await details.capture(path, 'After', (await details.read(path)).revision);
    const versions = (await details.read(path)).versions;
    expect(versions.map(v => v.name)).toEqual(['Before', 'After']);
    const id = versions[0]!.id;
    expect(await open().details.version(path, id)).toEqual(before);
    expect((await replace('fourth', true)).reviewVersions).toBe(2);
    expect(await store.inspectForCollection(path)).toMatchObject({ versionCount: 2, reviewVersions: 2 });
    await expect(store.copyVersion(path, id)).rejects.toThrow(VersionNeedsReview);
    expect(await details.version(path, id, 'preview')).toEqual(before);
    const stale = (await details.read(path)).revision!;
    await details.flagEarlier(path);
    await expect(details.checkVersion(path, id, stale)).rejects.toThrow(DetailsChanged);
    await details.checkVersion(path, id, (await details.read(path)).revision!);
    const { frames, interval } = await store.load(path);
    await store.save(path, { frames: frames.map(shot => ({ shot, state: shot.state })), interval });
    expect(await details.version(path, id)).toEqual(before);
    await expect(details.version(path, versions[1]!.id)).rejects.toThrow(VersionNeedsReview);
    expect(await store.inspectForCollection(path)).toMatchObject({ versionCount: 2, reviewVersions: 1 });
  });

  it('records a sensitive review without allowing reuse or modifying either image', async () => {
    const { details, open, storage, store } = setup();
    await details.capture(path, 'Before');
    await details.flagEarlier(path);
    const { revision, versions } = await details.read(path);
    const id = versions[0]!.id;
    const before = await details.version(path, id, 'preview');
    await details.checkVersion(path, id, revision!, 'sensitive');
    const saved = await open().details.read(path);
    expect(saved.versions[0]).toMatchObject({ sensitive: true, needsReview: true });
    expect(await details.version(path, id, 'preview')).toEqual(before);
    expect(await storage.readScreenshot(path)).toEqual(before);
    await expect(store.copyVersion(path, id)).rejects.toThrow(VersionNeedsReview);
    await expect(details.checkVersion(path, id, revision!)).rejects.toThrow(DetailsChanged);
    await details.flagEarlier(path);
    const latest = await details.read(path);
    expect(latest.versions[0]).toMatchObject({ sensitive: true, needsReview: true });
    await expect(details.version(path, id)).rejects.toThrow(VersionNeedsReview);
    await details.checkVersion(path, id, latest.revision!);
    expect((await details.read(path)).versions[0]?.sensitive).toBeUndefined();
    expect(await details.version(path, id)).toEqual(before);
  });

  it('blocks reuse if another client clears only the review flag and rejects malformed sensitivity metadata', async () => {
    const { details, storage, open } = setup();
    await details.capture(path, 'Before');
    const data = await details.read(path);
    const version = data.versions[0]!;
    version.sensitive = true;
    storage.put(file, JSON.stringify(data));
    await expect(open().details.version(path, version.id)).rejects.toThrow(VersionNeedsReview);
    storage.put(file, JSON.stringify({ ...data, versions: [{ ...version, sensitive: 'invalid' }] }));
    await expect(details.read(path)).rejects.toThrow('Unsupported or damaged screenshot details');
  });

  it('keeps names out of private paths, verifies stored bytes and creates a distinct copy without overwriting', async () => {
    const { storage, store, details } = setup();
    storage.put(path, readFileSync('tests/fixtures/ocr/12-form-with-marks.png'));
    await details.capture(path, '../Setup');
    const { versions, revision } = await details.read(path);
    const id = versions[0]!.id;
    await expect(details.capture(path, ' ../SETUP ', revision)).rejects.toThrow(VersionNameTaken);
    await expect(details.capture(path, ' ', revision)).rejects.toThrow(VersionNameTaken);
    expect(Object.keys(storage.snapshot()).sort()).toEqual([path, file, `${folder}/${id}.bin`].sort());
    storage.put('Docs/form - Setup.png', 'keep');
    const copy = await store.copyVersion(path, id);
    expect(copy).toBe('Docs/form - Setup 2.png');
    expect(storage.bytes(copy)).toEqual(storage.bytes(path));
    expect(storage.text('Docs/form - Setup.png')).toBe('keep');
    expect((await details.read(copy)).versions).toEqual([]);
    storage.put(`${folder}/${id}.bin`, fakeImage('changed'));
    await expect(details.version(path, id, 'preview')).rejects.toThrow(DetailsChanged);
  });

  it('rolls back a failed manifest write and avoids trashing unrelated files', async () => {
    const { storage, store, details } = setup();
    await details.review(path, { outdated: true });
    const before = storage.snapshot();
    storage.failOnce((operation, path) => operation === 'write' && path === file);
    await expect(details.capture(path, 'First', (await details.read(path)).revision)).rejects.toThrow();
    expect(storage.snapshot()).toEqual(before);
    storage.put(folder + '/personal.txt', 'keep');
    await store.trashOriginal(path, true);
    expect(storage.text(folder + '/personal.txt')).toBe('keep');
  });

  it('keeps private versions out of automatic recognition and portable exports even for explicit embeds', async () => {
    const { storage, store, details } = setup();
    await details.capture(path, 'First');
    const id = (await details.read(path)).versions[0]!.id;
    const privatePaths = [`${folder}/${id}.bin`, folder + '/old.png', file];
    storage.put(folder + '/old.png', fakeImage('earlier'));
    storage.failOnce(operation => operation === 'readBinary');
    for (const original of privatePaths) {
      expect(store.isScreenshot(original)).toBe(false);
      expect(await store.screenshotToRead(original)).toBeNull();
    }
    const markdown = [path, ...privatePaths].map(name => `![[${name}]]`).join('\n');
    const plan = prepareGuide('Setup.md', markdown, link => link, '_originals', {
      exportMissingImage: '(Missing)', exportExcludedImage: '(Excluded)',
    })();
    expect(plan.images.map(image => image.source)).toEqual([path]);
    expect(plan.markdown).not.toContain('.versions');
  });
});
