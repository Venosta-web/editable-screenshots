import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collection, generate } from '../scripts/vault-fixture';
import { exportSource } from '../src/imageText';
import { readRecord } from '../src/marks';
import { readSequence } from '../src/sequence';
import { framesPaths, originalPaths } from '../src/store/layout';
import { webpFrameCount } from '../src/webp';

describe('synthetic collection v1', () => {
  it('pins the usage and findings independently of the benchmark scanner', () => {
    const { images, notes, manifest } = collection();
    const rows = Object.values(manifest.expected);
    expect(manifest.version).toBe(1);
    expect(rows).toHaveLength(1500);
    expect(notes).toHaveLength(150);
    expect(notes.filter(n => n.path.startsWith('Archive/'))).toHaveLength(30);
    expect(images.filter(i => i.large)).toHaveLength(50);
    expect(images.filter(i => i.sequence)).toHaveLength(50);
    expect(rows.filter(r => r.uses === 0)).toHaveLength(150);
    expect(rows.filter(r => r.notes > 1)).toHaveLength(151);
    expect(rows.filter(r => r.uses > 1)).toHaveLength(301);
    expect(rows.reduce((total, row) => total + row.uses, 0)).toBe(1950);
    expect(manifest.expected[manifest.editor]).toMatchObject({ uses: 301, notes: 150 });
    expect(manifest.expected[manifest.change]).toMatchObject({ uses: 2, notes: 2, outside: false });
    expect(rows.filter(r => r.old)).toHaveLength(150);
    expect(rows.filter(r => r.missingOriginal)).toHaveLength(30);
    expect(rows.filter(r => r.outside)).toHaveLength(25);
    expect(rows.filter(r => r.reversible)).toHaveLength(25);
    expect(rows.filter(r => r.pending)).toHaveLength(30);
    expect(manifest.missing).toHaveLength(12);
  });

  it('matches the embeds and pending records in the generated Markdown, including archives', () => {
    const { notes, manifest } = collection();
    const uses = new Map<string, string[]>(), pending = new Set<string>();
    for (const { path, text } of notes) {
      const { embeds, sections } = exportSource(text.split('\n'));
      for (const { link } of embeds) {
        const list = uses.get(link) ?? [];
        list.push(path);
        uses.set(link, list);
      }
      for (const { pendingPath } of sections) if (pendingPath) pending.add(pendingPath);
    }
    for (const [path, expected] of Object.entries(manifest.expected)) {
      const actual = uses.get(path) ?? [];
      expect([actual.length, new Set(actual).size, pending.has(path)], path)
        .toEqual([expected.uses, expected.notes, expected.pending]);
      uses.delete(path);
    }
    expect([...uses.keys()]).toEqual(manifest.missing);
  });

  it('builds a new vault with valid image records and a separate one-file change', () => {
    const root = mkdtempSync(join(tmpdir(), 'vault-fixture-'));
    try {
      const manifest = generate(root);
      const vault = join(root, 'Vault');
      const read = (path: string) => readFileSync(join(vault, path));
      const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
      expect(readdirSync(vault).sort()).toEqual(['Archive', 'Captures', 'Guides']);
      expect(() => generate(root)).toThrow();
      const hashes = new Set<string>();
      for (const [path, expected] of Object.entries(manifest.expected)) {
        const bytes = read(path);
        const hash = digest(bytes);
        hashes.add(hash);
        const paths = originalPaths(path, '_originals');
        const frames = framesPaths(paths);
        expect(statSync(join(vault, path)).mtimeMs < Date.parse(manifest.olderThan)).toBe(expected.old);
        if (frames) {
          expect(webpFrameCount(bytes)).toBe(2);
          const sequence = readSequence(read(frames.record).toString())!;
          expect(sequence.fingerprint).toBe(hash);
          expect(sequence.frames.filter(f => !existsSync(join(vault, frames.folder, f.original))))
            .toHaveLength(expected.missingOriginal ? 1 : 0);
        } else if (existsSync(join(vault, paths.marks))) {
          const record = readRecord(read(paths.marks).toString());
          expect(record.fingerprint !== hash).toBe(expected.outside);
          expect(existsSync(join(vault, paths.image))).toBe(!expected.missingOriginal);
        } else expect(expected.missingOriginal).toBe(false);
      }
      expect(hashes.size).toBe(1500);
      expect(read(manifest.editor).readUInt32BE(16)).toBe(3840);
      expect(hashes.has(digest(readFileSync(join(root, 'replacement.png'))))).toBe(false);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }, 20000);
});
