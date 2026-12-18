import { describe, expect, it, vi } from 'vitest';
import { reviewExport, type ReviewSource } from '../src/exportReview';
import { withImageText } from '../src/imageText';
import { prepareGuide } from '../src/portableExport';

const t = { exportMissingImage: '(Missing)', exportExcludedImage: '(Excluded)' };
const resolve = (link: string) => link === 'absent.png' ? null : link === 'photo.png' ? 'Assets/photo.png' : link;
const prepare = (text: string) => prepareGuide('Setup.md', text, resolve, '_originals', t);
const signal = new AbortController().signal;
const inspect = async () => ({ excluded: [] });

describe('Review before export', () => {
  it('shows manual dates once, alongside the flag if present, without exporting review or version records', async () => {
    const plan = prepare('![[photo.png]] ![[current.png]] ![[photo.png]]')();
    const report = await reviewExport(plan, {
      inspect,
      reviewStatus: async path => ({ reviewedOn: '2004-02-29', outdated: path === 'Assets/photo.png',
        versions: [{ name: 'Private history' }] }),
    }, signal);
    expect(report.findings.outdated).toMatchObject([{ path: 'Assets/photo.png', reviewedOn: '2004-02-29' }]);
    expect(report.reviewed).toMatchObject([{ path: 'current.png', reviewedOn: '2004-02-29' }]);
    expect(JSON.stringify(report)).not.toContain('Private history');
    expect(plan.markdown).not.toContain('2004-02-29');
  });

  it('can have no findings even when an old value remains in an authored code sample', async () => {
    const example = [
      '```sh', 'connect --password old-sample-value', '![[absent.png]]',
      '<!-- image-text-pending: 7 screenshot: fake.png -->', '> [!image-text]- example', '```',
    ].join('\n');
    const plan = prepare('![[photo.png]]\n' + example)();
    const report = await reviewExport(plan, { inspect }, signal);
    expect(Object.values(report.findings).flat()).toEqual([]);
    expect(Object.values(report.exclusions).flat()).toEqual([]);
    expect(plan.markdown).toContain(example);
    expect(JSON.stringify(report)).not.toContain('old-sample-value');
  });

  it('uses the same embed and generated-section positions as the copy, without disclosing OCR text', async () => {
    const prose = ['# Install', '> 1. ![[photo.png]]', '![[pending.webp]]', '![[absent.png]]',
      '![[_originals/secret.png]]', '![[photo.png]]'].join('\n');
    const indexed = withImageText(prose, link => ['photo.png', 'pending.webp'].includes(link) ? resolve(link) : null,
      path => ({ fingerprint: 'abc', languages: 'eng', recognition: 7, areas: '', text: 'do not show',
        pending: path === 'pending.webp' ? true : undefined }));
    const plan = prepare(indexed)();
    const lines = indexed.split('\n');
    const lineOf = (part: string) => lines.findIndex(line => line.includes(part));
    const check = vi.fn<ReviewSource['inspect']>(async path => path === 'Assets/photo.png'
      ? { reversible: true, excluded: ['Assets/_originals/photo.png', 'Assets/_originals/photo.json'] }
      : { excluded: [] });
    const source: ReviewSource = {
      inspect: check,
      reviewStatus: async path => ({ outdated: path === 'pending.webp' }),
    };
    const report = await reviewExport(plan, source, signal);
    expect(check).toHaveBeenCalledTimes(2);
    const { findings, exclusions } = report;
    expect(findings.missing).toEqual([{ path: 'absent.png', position: { line: lineOf('absent.png'), ch: 0 } }]);
    expect(findings.reversible).toMatchObject([{ path: 'Assets/photo.png', position: { line: 1, ch: 5 } }]);
    expect(findings.pending).toEqual([{ path: 'pending.webp', position: { line: lineOf('![[pending.webp'), ch: 0 } }]);
    expect(findings.outdated).toEqual(findings.pending);
    expect(exclusions.attachment.map(item => item.path)).toEqual(['_originals/secret.png']);
    expect(exclusions.privateFiles.map(item => item.path)).toEqual(['Assets/_originals/photo.png', 'Assets/_originals/photo.json']);
    expect(exclusions.imageText).toEqual([{ path: 'Setup.md', position: { line: lineOf('[!image-text]'), ch: 0 } }]);
    expect(JSON.stringify(report)).not.toContain('do not show');
    expect(plan.markdown).not.toMatch(/do not show|image-text-pending|_originals/);
  });

  it('returns to the right embed when a short link matches a different vault path', async () => {
    const note = '![[photo.png]]\n![](../photo.png)\n![[photo.png]]';
    const plan = prepareGuide('Docs/Setup.md', note, link => link === 'photo.png' ? 'Docs/photo.png' : 'photo.png', '_originals', t)();
    const { findings } = await reviewExport(plan, { inspect: async () => ({ reversible: true, excluded: [] }) }, signal);
    expect(findings.reversible).toMatchObject([
      { path: 'Docs/photo.png', position: { line: 0 } },
      { path: 'photo.png', position: { line: 1 } },
    ]);
  });

  it('keeps the affected Frame numbers for all layouts and leaves the chosen output intact', async () => {
    const guide = prepare('![[demo.webp]] ![[demo.webp]]');
    const sequences = new Map([['demo.webp', { count: 4, missing: [3], fingerprint: 'abc' }]]);
    for (const mode of ['animated', 'stills', 'sheet'] as const) {
      const plan = guide(mode, sequences);
      const before = structuredClone(plan);
      const report = await reviewExport(plan, { inspect: async () => ({ reversible: [2, 4], excluded: [] }) }, signal);
      expect(report.findings.missingOriginal).toMatchObject([{ path: 'demo.webp', frames: [3] }]);
      expect(report.findings.reversible).toMatchObject([{ path: 'demo.webp', frames: [2, 4] }]);
      expect(plan).toEqual(before);
    }
  });

  it('reports absent and unreadable files and continues checking the rest of the guide', async () => {
    const plan = prepare('![[gone.png]] ![[bad.png]] ![[future.jpg]] ![[lost.png]]')();
    const { findings } = await reviewExport(plan, {
      inspect: async path => {
        if (path === 'bad.png') throw new Error('Read failed');
        return { missing: path === 'gone.png', unchecked: path === 'future.jpg',
          missingOriginal: path === 'lost.png', excluded: [] };
      },
      reviewStatus: async path => {
        if (path === 'future.jpg') throw new Error('Review status unavailable');
        return { outdated: path === 'bad.png' };
      },
    }, signal);
    expect(findings.missing.map(item => item.path)).toEqual(['gone.png']);
    expect(findings.unchecked.map(item => item.path)).toEqual(['bad.png', 'future.jpg']);
    expect(findings.outdated.map(item => item.path)).toEqual(['bad.png']);
    expect(findings.missingOriginal.map(item => item.path)).toEqual(['lost.png']);
  });

  it('stops at cancellation without reading further metadata or publishing a partial report', async () => {
    const controller = new AbortController();
    const check = vi.fn(async () => {
      controller.abort();
      return { excluded: [] };
    });
    const plan = prepare('![[first.png]] ![[last.png]]')();
    await expect(reviewExport(plan, { inspect: check }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(check).toHaveBeenCalledOnce();
  });
});
