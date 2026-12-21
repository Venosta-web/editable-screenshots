import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js/lib/zip-core-custom.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportFolder, IncompleteExport } from '../src/exportFolder';
import { reviewExport } from '../src/exportReview';
import { withImageText } from '../src/imageText';
import { prepareGuide } from '../src/portableExport';
import { IncompleteSequence, inspectSequences, sheetLayout } from '../src/sequenceExport';

const t = { exportMissingImage: '(Missing)', exportExcludedImage: '(Excluded)' };
const note = 'Guides/Netzwerk einrichten.md';
const plan = (text: string, resolve: (link: string) => string | null = (link) => link) =>
  prepareGuide(note, text, resolve, 'Backups', t)();
const fixture = (name: string) => readFileSync(new URL(`./fixtures/webp/${name}`, import.meta.url));

describe('Portable Markdown', () => {
  it('resolves links in order, preserves titles and aliases, and deduplicates by resolved file', () => {
    const text = [
      '> 1. ![[A/Fenster 1.png|320]] and ![[B/Fenster 1.png|Settings]]',
      '![Keep alt](<../A/Fenster 1.png> "Keep title")',
      '| ![[A/Fenster 1.png\\|100]] | ![Nähe](B/Fenster%201.png) |',
    ].join('\r\n');
    const result = plan(text, (link) => link.replace(/^\.\.\//, ''));
    expect(result.markdown).toBe([
      '> 1. ![Fenster 1.png](images/Fenster%201.png) and ![Settings](images/Fenster%201-2.png)',
      '![Keep alt](<images/Fenster%201.png> "Keep title")',
      '| ![Fenster 1.png](images/Fenster%201.png) | ![Nähe](images/Fenster%201-2.png) |',
    ].join('\r\n'));
    expect(result.images).toEqual([
      { source: 'A/Fenster 1.png', names: ['Fenster 1.png'] },
      { source: 'B/Fenster 1.png', names: ['Fenster 1-2.png'] },
    ]);
  });

  it('keeps filenames portable across normalization, reserved names, existing suffixes and case differences', () => {
    const paths = ['a/Ä.png', 'b/ä-2.png', 'b/A\u0308.PNG', 'a/CON.jpg', 'b/80% (Test).webp'];
    const result = plan(paths.map(path => `![[${path}]]`).join(' '));
    expect(result.images.flatMap(({ names }) => names)).toEqual(['Ä.png', 'ä-2.png', 'Ä-3.PNG', '_CON.jpg', '80% (Test).webp']);
    expect(result.markdown).toContain('(images/80%25%20%28Test%29.webp)');
  });

  it('keeps descriptive labels on missing images and treats examples in titles as text', () => {
    const text = [
      '![Select [OK]](gone.png) and ![[gone.jpg|Click **Apply**]]',
      '![Save](file.png "Write ![[example.png]] here")',
      '![Remote](https://example.com/image.jpg "See ![[remote.png]]")',
    ];
    const result = plan(text.join('\n'), link => link.startsWith('gone') ? null : link);
    expect(result.markdown).toBe([
      'Select [OK] (Missing) and Click \\*\\*Apply\\*\\* (Missing)',
      '![Save](images/file.png "Write ![[example.png]] here")', text[2],
    ].join('\n'));
    expect(result.images.map(image => image.source)).toEqual(['file.png']);
    expect(result.missing).toEqual(['gone.png', 'gone.jpg']);
  });

  it('omits generated and pending sections while keeping authored instructions and examples unchanged', () => {
    const prose = [
      '---', 'example: "![[property.png]]"', '---', '# Setup',
      'Use `` `![[cmd.png]]` `` here. <!-- ![[hidden.png]] -->',
      '```md', '![[example.png]]', '> [!image-text]- A sample', '> Keep this.', '```',
      '%% ![ignored](example.png) %%', '\\![[literal.png]]', '![External](https://example.com/image.png)',
    ].join('\n');
    const original = prose + '\n> - ![[first.png]]\n>\n>   **Step one**\n![[second.png]]\n\n`echo ok`\n';
    const resolve = (link: string) => ['first.png', 'second.png'].includes(link) ? link : null;
    const indexed = withImageText(original, resolve, (path) => ({
      recognition: 7, fingerprint: 'abc', languages: 'eng', areas: '', text: 'Never share',
      pending: path === 'second.png' ? true : undefined,
    }));
    expect(indexed).toContain('image-text-pending');
    expect(indexed).toContain('Never share');
    const result = plan(indexed, resolve);
    expect(result.missing).toEqual([]);
    expect(result.markdown).toBe(original.replace('![[first.png]]', '![first.png](images/first.png)')
      .replace('![[second.png]]', '![second.png](images/second.png)'));
  });

  it('keeps indented code intact and handles parentheses in a local Markdown link', () => {
    const code = 'Example\n\n    ![[sample.png]]\n    ![ex](other.png)\n\n';
    const result = plan(code + '![Step](./shots/Setup(1).png "title")');
    expect(result.markdown).toBe(code + '![Step](images/Setup%281%29.png "title")');
    expect(result.images).toEqual([{ names: ['Setup(1).png'], source: './shots/Setup(1).png' }]);
  });

  it('distinguishes code samples from nested list embeds and strips their generated records', () => {
    const example = [
      '- ```md', '  ```example', '  ![[fake.png]]', '  > [!image-text]- example', '  ```',
      '', 'Example', '', '    > [!image-text]- sample', '    ![[sample.png]]', '',
    ].join('\n');
    const original = '> 12. ![[real.png]]\n>\n>     ![[pending.png]]\n';
    const indexed = withImageText(original, (link) => ['real.png', 'pending.png'].includes(link) ? link : null,
      (path) => ({ recognition: 7, fingerprint: 'abc', languages: 'eng', areas: '', text: 'Never share',
        pending: path === 'pending.png' ? true : undefined }));
    expect(indexed).toContain('image-text-pending');
    expect(indexed).toContain('Never share');
    expect(plan(example + '\n' + indexed).markdown).toBe(
      example + '\n> 12. ![real.png](images/real.png)\n>\n>     ![pending.png](images/pending.png)\n');
  });

  it('excludes raw links and resolved paths under a previous custom Originals folder only at that location', () => {
    const previous = ['Guides/Privé'];
    const blocked = ['Guides/Prive\u0301/secret.png', 'alias.png', 'guides/PRIVÉ/other/shot.jpg'];
    const allowed = ['Other/Privé/shot.png', 'Guides/Privée/shot.png'];
    const result = prepareGuide(note, [...blocked, ...allowed].map(link => `![[${link}]]`).join('\n'),
      link => link === 'alias.png' ? 'Guides/Privé/secret.png' : blocked.includes(link) ? null : link,
      'Backups', t, previous)();
    expect(result.excluded).toEqual(blocked);
    expect(result.missing).toEqual([]);
    expect(result.images.map(image => image.source)).toEqual(allowed);
  });

  it('reports unresolved and excluded embeds without copying Originals, sidecars, Frames or versions', () => {
    const blocked = ['Backups/key.png', '_originals/old.jpg', 'key.json', 'key.frames/1.png', 'key.versions/one.png',
      'Backups/history/old.webp', 'Versions/before.png', 'internal.png', 'manual.pdf'];
    const result = plan([...blocked, 'missing.png', 'missing.png'].map(link => `![[${link}]]`).join('\n'),
      link => link === 'internal.png' ? 'Other/BACKUPS/key.png' : link === 'missing.png' ? null : link);
    expect(result.excluded).toEqual(blocked);
    expect(result.images).toEqual([]);
    expect(result.missing).toEqual(['missing.png']);
    expect(result.markdown.split('\n')).toEqual([...blocked.map(() => t.exportExcludedImage), '(Missing)', '(Missing)']);
  });
});

describe('Sequence layouts', () => {
  const source = 'A/Netzwerk.webp';
  const prepare = (text: string) => prepareGuide(note, text, link => link, 'Backups', t);
  const animated = new Uint8Array(fixture('animated.webp')).buffer;
  const host = {
    read: async () => animated,
    inventory: async () => ({ count: 2, missing: [2] }),
  };
  const { signal } = new AbortController();

  it('previews each layout from one snapshot and reuses the expanded files across repeated embeds', async () => {
    const guide = prepare([
      '![[Netzwerk-frame-1.png]]', '> 1. ![[A/Netzwerk.webp|Settings]]',
      '| ![Setup](A/Netzwerk.webp "Run") |', '`![[A/Netzwerk.webp]]`',
    ].join('\r\n'));
    const read = vi.fn(host.read);
    const sequences = await inspectSequences(guide().images, { ...host, read }, signal);
    expect(read).toHaveBeenCalledExactlyOnceWith(source);
    expect(sequences.get(source)).toMatchObject({ count: 2, missing: [2] });
    const stills = guide('stills', sequences);
    expect(stills.images.flatMap(group => group.names)).toEqual([
      'Netzwerk-frame-1.png', 'Netzwerk-frame-1-2.png', 'Netzwerk-frame-2.png',
    ]);
    expect(stills.markdown).toBe([
      '![Netzwerk-frame-1.png](images/Netzwerk-frame-1.png)',
      '> 1. ![Settings](images/Netzwerk-frame-1-2.png)  ',
      '>    ![Settings](images/Netzwerk-frame-2.png)',
      '| ![Setup](images/Netzwerk-frame-1-2.png "Run")<br>![Setup](images/Netzwerk-frame-2.png "Run") |',
      '`![[A/Netzwerk.webp]]`',
    ].join('\r\n'));
    const sheet = guide('sheet', sequences);
    expect(sheet.images[1]!.names).toEqual(['Netzwerk-sheet.png']);
    expect(sheet.markdown.match(/images\/Netzwerk-sheet\.png/g)).toHaveLength(2);
    expect(guide('animated', sequences).markdown).toBe(guide().markdown);
  });

  it('recognises flattened animations without editing records and keeps ordinary WebPs intact', async () => {
    const guide = prepare('![[A/Netzwerk.webp]] ![[Still.webp]]');
    const sequences = await inspectSequences(guide().images, {
      inventory: async () => null,
      read: async path => path === source ? animated : new Uint8Array(fixture('red-lossless.webp')).buffer,
    }, signal);
    expect(guide('stills', sequences).images.flatMap(group => group.names)).toEqual([
      'Netzwerk-frame-1.png', 'Netzwerk-frame-2.png', 'Still.webp',
    ]);
  });

  it('blocks a missing last Frame, a truncated WebP and a sequence overwritten by Frame 1', async () => {
    const inventory = async () => ({ count: 3, missing: [] });
    await expect(inspectSequences([{ source }], { ...host, inventory }, signal))
      .rejects.toMatchObject({ path: source, expected: 3, found: 2 });
    for (const data of [animated.slice(0, -4), new Uint8Array(fixture('red-lossless.webp')).buffer]) {
      await expect(inspectSequences([{ source }], { ...host, read: async () => data }, signal))
        .rejects.toBeInstanceOf(IncompleteSequence);
    }
  });

  it('keeps the last tile on the printed page and bounds large sheets without stretching Frames', () => {
    const sheet = sheetLayout({ width: 800, height: 418 }, 3);
    expect(sheet.height).toBeLessThan(sheet.width * 1.1);
    expect(sheet.position(0).x).toBeLessThan(sheet.position(1).x);
    expect(sheet.position(2).y).toBeGreaterThan(sheet.position(1).y);
    expect(sheet.position(2).y + sheet.tileHeight).toBeLessThan(sheet.height);
    const large = sheetLayout({ width: 6400, height: 3200 }, 40);
    expect(Math.max(large.width, large.height)).toBeLessThanOrEqual(8192);
    expect(large.w / large.h).toBeCloseTo(2, 2);
  });
});

// Exercise the browser directory contract against real files in a disposable folder.
function directory(path: string, failWrite?: string, failClose = false): FileSystemDirectoryHandle {
  return {
    name: basename(path),
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      const target = join(path, name);
      if (!existsSync(target) && options?.create) mkdirSync(target);
      if (!existsSync(target)) throw new DOMException('Missing', 'NotFoundError');
      if (!statSync(target).isDirectory()) throw new DOMException('File', 'TypeMismatchError');
      return directory(target, failWrite, failClose);
    },
    async getFileHandle(name: string) {
      const target = join(path, name);
      writeFileSync(target, '', { flag: 'wx' });
      const chunks: Uint8Array[] = [];
      return { name, kind: 'file', getFile: async () => statSync(target), createWritable: async () => ({
        write: async (bytes: Uint8Array) => {
          if (name === failWrite) throw new DOMException('No space', 'QuotaExceededError');
          chunks.push(bytes.slice());
        },
        close: async () => {
          if (failClose) throw new DOMException('Could not commit', 'NotAllowedError');
          writeFileSync(target, Buffer.concat(chunks));
        },
        abort: async () => {},
      }) };
    },
    async removeEntry(name: string) {
      const target = join(path, name);
      if (statSync(target).isDirectory()) rmdirSync(target);
      else unlinkSync(target);
    },
  } as unknown as FileSystemDirectoryHandle;
}

// Read the archive as a recipient would, verifying each entry's checksum before comparing bytes.
async function extract(file: string, root: string) {
  const zip = new ZipReader(new Uint8ArrayReader(readFileSync(file)), { useWebWorkers: false, checkCrc32: true });
  try {
    for (const entry of await zip.getEntries()) {
      expect(entry.filename).toMatch(/^(?:images\/(?:[^/\\]+)?|[^/\\]+\.md)$/);
      const target = join(root, entry.filename);
      if (entry.directory) mkdirSync(target);
      else writeFileSync(target, await entry.getData(new Uint8ArrayWriter()), { flag: 'wx' });
    }
  } finally {
    await zip.close();
  }
}

describe('Portable export destinations', () => {
  const dirs: string[] = [];
  function destination() {
    const root = mkdtempSync(join(tmpdir(), 'portable-guide-'));
    dirs.push(root);
    return root;
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const guide = plan('![[a/Größe 1.png]] ![[b/Größe 1.png]]\n![[a/Größe 1.png]] ![[steps.webp]]\n![[Backups/hidden.png]]');
  const bytes = [fixture('still.png'), fixture('animated.png'), fixture('animated.webp')];
  const read = async (path: string) => new Uint8Array(bytes[guide.images.findIndex(image => image.source === path)]!).buffer;

  it.each(['animated', 'stills', 'sheet'] as const)('extracts the same files and bytes with or without review (%s)', async mode => {
    // Node has no WebCodecs or OffscreenCanvas. Give the real sequence exporter two distinct decoded Frames.
    vi.stubGlobal('ImageDecoder', class {
      tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } };
      async decode({ frameIndex }: { frameIndex: number }) {
        return { complete: true, image: { displayWidth: 160, displayHeight: 100, frameIndex, close() {} } };
      }
      close() {}
    });
    vi.stubGlobal('OffscreenCanvas', class {
      frame = 0;
      getContext() { return this; }
      fillRect() {}
      fillText() {}
      drawImage(image: { frameIndex: number }) { this.frame = image.frameIndex; }
      async convertToBlob() { return new Blob([new Uint8Array(bytes[this.frame]!)]); }
    });
    const root = destination();
    const { signal } = new AbortController();
    const build = prepareGuide(note, [
      '![[a/Größe 1.png]] ![[b/Größe 1.png]]', '![[a/Größe 1.png]]', '![[steps.webp]]',
      '<!-- image-text-pending: 7 screenshot: steps.webp -->', '> [!image-text]- Image text', '> private OCR',
      '', '![[Backups/hidden.png]] ![[missing.png]]', '```sh', 'echo Grüße', '```',
    ].join('\r\n'), link => link === 'missing.png' ? null : link, 'Backups', t);
    const sequences = await inspectSequences(build().images, { read, inventory: async () => null }, signal);
    const selected = build(mode, sequences);
    const folder = join(root, await exportFolder(directory(root), selected, read, signal, () => {}));
    const paths = (dir: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort();
    for (const review of [false, true]) {
      if (review) {
        const report = await reviewExport(selected, {
          inspect: async () => ({ reversible: true, excluded: ['Backups/hidden.json'] }),
        }, signal);
        expect(report.findings.pending).toHaveLength(1);
      }
      const name = await exportFolder(directory(root), selected, read, signal, () => {}, 'zip');
      const extracted = destination();
      await extract(join(root, name), extracted);
      expect(paths(extracted)).toEqual(paths(folder));
      for (const path of paths(folder)) {
        if (path !== 'images') expect(readFileSync(join(extracted, path))).toEqual(readFileSync(join(folder, path)));
      }
      const file = pathToFileURL(join(extracted, selected.folder + '.md'));
      const text = readFileSync(file, 'utf8');
      expect(text).toContain('echo Grüße');
      expect(text).not.toMatch(/private OCR|image-text-pending|Backups/);
      const links = [...text.matchAll(/!\[.*?\]\((.*?)\)/g)];
      expect(links).toHaveLength(mode === 'stills' ? 5 : 4);
      for (const link of links) expect(existsSync(new URL(link[1]!, file))).toBe(true);
    }
  });

  it('reserves names taken by files or directories and includes an empty images folder', async () => {
    const root = destination(), extracted = destination();
    writeFileSync(join(root, guide.folder + '.zip'), 'existing');
    mkdirSync(join(root, guide.folder + ' (2).zip'));
    const name = await exportFolder(directory(root), plan('Text only'), read, new AbortController().signal, () => {}, 'zip');
    expect(name).toBe(guide.folder + ' (3).zip');
    await extract(join(root, name), extracted);
    expect(readdirSync(extracted)).toEqual([guide.folder + '.md', 'images']);
    expect(readFileSync(join(extracted, guide.folder + '.md'), 'utf8')).toBe('Text only');
    expect(readFileSync(join(root, guide.folder + '.zip'), 'utf8')).toBe('existing');
  });

  it.each(['before', 'midway', 'write', 'close', 'source'])('never publishes a failed ZIP (%s)', async failure => {
    const root = destination();
    const previous = guide.folder + '.zip';
    const next = guide.folder + ' (2).zip';
    writeFileSync(join(root, previous), 'earlier archive');
    const controller = new AbortController();
    if (failure === 'before') controller.abort();
    const load = vi.fn(async (path: string) => {
      if (path === guide.images[1]!.source) {
        if (failure === 'source') throw new Error('Removed during export');
        if (failure === 'midway') controller.abort();
      }
      return read(path);
    });
    const parent = directory(root, failure === 'write' ? next : undefined, failure === 'close');
    await expect(exportFolder(parent, guide, load, controller.signal, () => {}, 'zip')).rejects.toThrow();
    if (failure === 'midway') expect(load).toHaveBeenCalledTimes(2);
    if (failure === 'close') expect(load).toHaveBeenCalledTimes(3);
    expect(readdirSync(root)).toEqual([previous]);
    expect(readFileSync(join(root, previous), 'utf8')).toBe('earlier archive');
  });

  it('leaves a ZIP alone if another writer replaces it while the export is in progress', async () => {
    const root = destination();
    const target = join(root, guide.folder + '.zip');
    await expect(exportFolder(directory(root), guide, read, new AbortController().signal, (_file, done) => {
      if (done === 1) writeFileSync(target, 'user edit');
    }, 'zip')).rejects.toThrow('Archive changed');
    expect(readFileSync(target, 'utf8')).toBe('user edit');
  });

  it('names the incomplete ZIP when destination access is lost during cleanup', async () => {
    const parent = directory(destination(), guide.folder + '.zip');
    parent.removeEntry = async () => { throw new DOMException('Permission lost', 'NotAllowedError'); };
    await expect(exportFolder(parent, guide, read, new AbortController().signal, () => {}, 'zip'))
      .rejects.toMatchObject({ destination: guide.folder + '.zip' });
  });

  it('rolls back earlier files if an animation changes between preview and writing', async () => {
    const root = destination();
    const { signal } = new AbortController();
    const build = prepareGuide(note, '![[photo.png]] ![[demo.webp]]', link => link, 'Backups', t);
    const sequences = await inspectSequences(build().images, {
      read: async () => new Uint8Array(fixture('animated.webp')).buffer, inventory: async () => null,
    }, signal);
    const changed = async (path: string) => new Uint8Array(fixture(path === 'photo.png' ? 'still.png' : 'red-lossless.webp')).buffer;
    await expect(exportFolder(directory(root), build('stills', sequences), changed, signal, () => {}))
      .rejects.toMatchObject({ path: 'demo.webp' });
    expect(readdirSync(root)).toEqual([]);
  });

  it('opens offline, follows every link and writes only the intended guide and finished images', async () => {
    const root = destination();
    writeFileSync(join(root, guide.folder), 'existing file');
    mkdirSync(join(root, guide.folder + ' (2)'));
    writeFileSync(join(root, guide.folder + ' (2)', 'prior.md'), 'previous export');
    const readImage = vi.fn(read);
    const name = await exportFolder(directory(root), guide, readImage, new AbortController().signal, () => {});
    expect(name).toBe(guide.folder + ' (3)');
    expect(readImage.mock.calls.map(([path]) => path)).toEqual(['a/Größe 1.png', 'b/Größe 1.png', 'steps.webp']);
    const folder = join(root, name);
    expect(readdirSync(folder)).toEqual([guide.folder + '.md', 'images']);
    expect(readdirSync(join(folder, 'images')).sort()).toEqual(['Größe 1-2.png', 'Größe 1.png', 'steps.webp']);
    const file = pathToFileURL(join(folder, guide.folder + '.md'));
    const links = [...readFileSync(file, 'utf8').matchAll(/!\[.*?\]\((.*?)\)/g)];
    expect(links.map(match => readFileSync(new URL(match[1]!, file)))).toEqual([bytes[0], bytes[1], bytes[0], bytes[2]]);
    expect(readFileSync(join(root, guide.folder), 'utf8')).toBe('existing file');
    expect(readFileSync(join(root, guide.folder + ' (2)', 'prior.md'), 'utf8')).toBe('previous export');
  });

  const failures = ['before', 'during', 'read error', 'changed format', 'write error'];
  it.each(failures)('leaves the previous export alone on cancellation or failure (%s)', async (mode) => {
    const root = destination();
    const previous = join(root, guide.folder);
    mkdirSync(previous);
    writeFileSync(join(previous, 'keep.md'), 'previous export');
    const controller = new AbortController();
    if (mode === 'before') controller.abort();
    const load = async (path: string) => {
      if (path === guide.images[1]!.source) {
        if (mode === 'read error') throw new Error('Removed during export');
        if (mode === 'changed format') return new TextEncoder().encode('{"private":true}').buffer;
        controller.abort();
      }
      return read(path);
    };
    const target = directory(root, mode === 'write error' ? guide.folder + '.md' : undefined);
    await expect(exportFolder(target, guide, mode === 'write error' ? read : load, controller.signal, () => {})).rejects.toThrow();
    expect(readdirSync(root)).toEqual([guide.folder]);
    expect(readFileSync(join(previous, 'keep.md'), 'utf8')).toBe('previous export');
  });

  it('does not remove an unrelated file that appeared in the new folder during cancellation', async () => {
    const root = destination();
    const controller = new AbortController();
    const unrelated = join(root, guide.folder, 'other.md');
    await expect(exportFolder(directory(root), guide, read, controller.signal, () => {
      writeFileSync(unrelated, 'user edit');
      controller.abort();
    })).rejects.toThrow(IncompleteExport);
    expect(readFileSync(unrelated, 'utf8')).toBe('user edit');
    expect(readdirSync(join(root, guide.folder))).toEqual(['other.md']);
  });
});
