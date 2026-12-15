import type { Pixels } from '../src/ocr/prepare.ts';
import { readingOrder } from '../src/ocr/readingOrder.ts';
import { windowsLanguagePrefixes } from '../src/ocr/windowsOcr.ts';
import { foundPhrases, scoreQuality, type QualityScore } from './ocr-quality-score.ts';

export interface Fixture {
  file: string;
  languages: string[];
  words: string;
  phrases?: string[];
}

/** Count a Screenshot once even when both manifests include its transcription. */
export function comparisonCases(quality: Fixture[], search: Fixture[]): Fixture[] {
  const cases = new Map<string, Fixture>();
  for (const entry of [...quality, ...search]) {
    const { file, words } = entry;
    if (!/^[\w-]+\.png$/.test(file) || !words || !/[\p{L}\p{N}]/u.test(words)) {
      throw new Error('Expected a synthetic PNG filename and transcription');
    }
    const languages = readingOrder(entry.languages);
    const previous = cases.get(file);
    if (previous && (previous.words !== words || previous.languages.join('+') !== languages.join('+'))) {
      throw new Error(`Conflicting OCR fixtures for ${file}`);
    }
    cases.set(file, { ...entry, languages, phrases: entry.phrases ?? previous?.phrases });
  }
  return [...cases.values()];
}

export interface Score extends QualityScore {
  hits: number;
  phrases: number;
  ms: number;
}

export interface Run {
  selected?: string;
  startupMs?: number;
  error?: string;
  scores: Map<string, Score>;
  missed: string[];
}

interface Engine {
  start(languages: string[]): Promise<string>;
  read(pixels: Pixels): Promise<string>;
  terminate(): Promise<void> | void;
}

export const repeats = 3;

export function windowsUnavailable(languages: string[], available: string[] | null): string | undefined {
  if (available === null) return 'Windows OCR language check failed';
  const preferred = windowsLanguagePrefixes(languages)[0];
  if (!available.some(tag => tag.toLowerCase().split('-')[0] === preferred)) {
    return `missing Windows OCR language ${preferred}`;
  }
}

/** One instance per reading order. Never let a user-profile fallback stand in for the requested Windows language. */
export async function measure(
  engine: Engine, cases: Fixture[], pixelsOf: (file: string) => Pixels, windows: boolean,
): Promise<Run> {
  const run: Run = { scores: new Map(), missed: [] };
  const first = cases[0]!;
  let stage = 'startup';
  try {
    const start = performance.now();
    run.selected = await engine.start(first.languages);
    run.startupMs = performance.now() - start;
    const preferred = windowsLanguagePrefixes(first.languages)[0];
    if (windows && run.selected.toLowerCase().split('-')[0] !== preferred) {
      run.error = `requested ${preferred}, Windows selected ${run.selected} instead`;
      return run;
    }

    stage = 'warm-up';
    await engine.read(pixelsOf(first.file));
    for (const { file, words, phrases = [] } of cases) {
      stage = `reading ${file}`;
      const pixels = pixelsOf(file);
      const start = performance.now();
      const text = await engine.read(pixels);
      for (let i = 1; i < repeats; i++) await engine.read(pixels);
      const ms = (performance.now() - start) / repeats;
      const found = foundPhrases(text, phrases);
      run.scores.set(file, { ...scoreQuality(text, words), hits: found.length, phrases: phrases.length, ms });
      for (const phrase of phrases) if (!found.includes(phrase)) run.missed.push(`${file} — ${phrase}`);
    }
  } catch {
    // Limit shareable diagnostics to the stage and synthetic filename. Native errors can contain local paths.
    run.error = `failed during ${stage}`;
  } finally {
    await engine.terminate();
  }
  return run;
}

export function total(runs: Run[]): Score | undefined {
  if (runs.some(run => run.error)) return undefined;
  const sum: Score = { hits: 0, phrases: 0, found: 0, expected: 0, accented: { found: 0, expected: 0 }, extra: 0, junk: 0, ms: 0 };
  for (const run of runs) {
    for (const score of run.scores.values()) {
      sum.hits += score.hits;
      sum.phrases += score.phrases;
      sum.found += score.found;
      sum.expected += score.expected;
      sum.accented.found += score.accented.found;
      sum.accented.expected += score.accented.expected;
      sum.extra += score.extra;
      sum.junk += score.junk;
      sum.ms += score.ms;
    }
  }
  return sum;
}

interface Group {
  cases: Fixture[];
  windows: Run;
  tesseract: Run;
}

function startup(run: Run): string {
  const ready = run.startupMs === undefined ? '' : `${run.selected} in ${Math.round(run.startupMs)} ms`;
  return run.error ? `**Unavailable** (${run.error})${ready ? ' · ' + ready : ''}` : ready;
}

const ratio = (hits: number, count: number) => count ? `${hits}/${count}` : '—';
const metrics: [string, (score: Score) => string | number][] = [
  ['Search phrases', s => ratio(s.hits, s.phrases)],
  ['Exact words', s => ratio(s.found, s.expected)],
  ['Accented', s => ratio(s.accented.found, s.accented.expected)],
  ['Extra words', s => s.extra],
  ['Junk lines', s => s.junk],
  ['Read (ms)', s => Math.round(s.ms)],
];

export function comparisonTables(groups: Group[]): string {
  const windows = total(groups.map(g => g.windows));
  const tesseract = total(groups.map(g => g.tesseract));
  const lines = [
    '| Total | Windows OCR | Tesseract |',
    '| --- | ---: | ---: |',
    ...metrics.map(([label, value]) =>
      `| ${label} | ${windows ? value(windows) : 'Incomplete'} | ${tesseract ? value(tesseract) : 'Incomplete'} |`),
    '',
    'Each cell below shows **Windows OCR · Tesseract**. A dash means no expected phrases or accented words.',
    '',
    `Times are means of ${repeats} reads after one warm-up per engine and language group. The first timed read supplies the scores.`,
    'Total read time sums the means before rounding. Startup is separate.',
  ];
  for (const group of groups) {
    const { cases, windows, tesseract } = group;
    lines.push('',
      `## Reading order ${cases[0]!.languages.join('+')}`, '',
      `- Windows OCR — ${startup(windows)}`,
      `- Tesseract — ${startup(tesseract)}`, '',
      `| Screenshot | ${metrics.map(([label]) => label).join(' | ')} |`,
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const { file } of cases) {
      const win = windows.scores.get(file);
      const tess = tesseract.scores.get(file);
      const cells = metrics.map(([, value]) => `${win ? value(win) : 'n/a'} · ${tess ? value(tess) : 'n/a'}`);
      lines.push(`| ${file} | ${cells.join(' | ')} |`);
    }
    if (windows.missed.length) lines.push('', `Windows OCR missed ${windows.missed.join(', ')}.`);
    if (tesseract.missed.length) lines.push('', `Tesseract missed ${tesseract.missed.join(', ')}.`);
  }
  return lines.join('\n');
}
