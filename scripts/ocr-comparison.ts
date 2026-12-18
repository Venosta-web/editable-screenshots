import { areaPixels, windowsPrepare, type Area, type Pixels } from '../src/ocr/prepare.ts';
import { readingOrder } from '../src/ocr/readingOrder.ts';
import { windowsLanguagePrefixes } from '../src/ocr/windowsOcr.ts';
import { scoreExact } from './ocr-exact-score.ts';
import { foundPhrases, scoreQuality, type QualityScore } from './ocr-quality-score.ts';

export interface Fixture {
  file: string;
  languages: string[];
  words: string;
  phrases?: string[];
  exact?: boolean;
  identifiers?: string[];
  area?: Area;
  excluded?: string[];
}

/** Merge shared quality and Search images. Exact cases have their own reading order and scope. */
export function comparisonCases(quality: Fixture[], search: Fixture[], exact: Fixture[] = []): Fixture[] {
  const cases = new Map<string, Fixture>();
  for (const entry of [...quality, ...search, ...exact.map(entry => ({ ...entry, exact: true }))]) {
    const { file, words } = entry;
    if (!/^[\w-]+\.(png|jpg)$/.test(file) || !words || !/[\p{L}\p{N}]/u.test(words)) {
      throw new Error('Expected a synthetic PNG or JPEG filename and transcription');
    }
    const languages = readingOrder(entry.languages);
    const previous = cases.get(file);
    if (previous && (previous.words !== words || previous.languages.join('+') !== languages.join('+')
      || previous.exact || entry.exact)) {
      throw new Error(`Conflicting OCR fixtures for ${file}`);
    }
    cases.set(file, { ...entry, languages, phrases: entry.phrases ?? previous?.phrases });
  }
  return [...cases.values()];
}

export interface Score extends QualityScore {
  hits: number;
  phrases: number;
  terms: { found: number; expected: number; wrong: number; extra: number };
  identifiers: { found: number; expected: number };
  ms: number;
  reads: number[];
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

/** Benchmark only. Keep the existing pixels for second languages and avoid fractional enlargements. */
export function selectiveScale(languages: string[], { width, height }: Pick<Pixels, 'width' | 'height'>) {
  const englishOnly = languages.length === 1 && languages[0] === 'eng';
  return englishOnly && Math.max(width, height) * 3 <= windowsPrepare.targetSide
    ? { ...windowsPrepare, maxScale: 3 }
    : windowsPrepare;
}

function scopedPixels(entry: Fixture, pixelsOf: (file: string) => Pixels): Pixels {
  const image = pixelsOf(entry.file);
  const pixels = entry.area ? areaPixels(image, entry.area) : image;
  if (!pixels) throw new Error('Empty Text recognition area');
  return pixels;
}

function containsExcluded(entry: Fixture, text: string): boolean {
  return !!entry.excluded?.length && scoreExact(text, entry.words, entry.excluded).excluded.length > 0;
}

function exactCounts(text: string, entry: Fixture) {
  const terms = { found: 0, expected: 0, wrong: 0, extra: 0 };
  const identifiers = { found: 0, expected: 0 };
  if (entry.exact) {
    const result = scoreExact(text, entry.words, entry.excluded);
    terms.found = result.found;
    terms.expected = result.expected;
    terms.wrong = result.wrong.length;
    terms.extra = result.extra.length;
    // Use the same alignment, so a duplicate elsewhere cannot repair a misread identifier.
    const ids = new Set(entry.identifiers);
    identifiers.expected = entry.words.normalize('NFC').split(/\s+/).filter(term => ids.has(term)).length;
    identifiers.found = identifiers.expected - result.missed.filter(term => ids.has(term)).length
      - result.wrong.filter(pair => ids.has(pair.expected)).length;
  }
  return { terms, identifiers };
}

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
    const warmup = await engine.read(scopedPixels(first, pixelsOf));
    if (containsExcluded(first, warmup)) {
      run.error = `excluded text during warm-up on ${first.file}`;
      return run;
    }
    for (const entry of cases) {
      const { file, words, phrases = [] } = entry;
      stage = `reading ${file}`;
      const pixels = scopedPixels(entry, pixelsOf);
      const reads: number[] = [];
      let text = '';
      for (let i = 0; i < repeats; i++) {
        const start = performance.now();
        const output = await engine.read(pixels);
        reads.push(performance.now() - start);
        if (containsExcluded(entry, output)) {
          run.error = `excluded text on ${file}, read ${i + 1}`;
          return run;
        }
        if (i === 0) text = output;
      }
      const ms = reads.reduce((a, b) => a + b) / repeats;
      const found = foundPhrases(text, phrases);
      run.scores.set(file, {
        ...scoreQuality(text, words), ...exactCounts(text, entry), hits: found.length, phrases: phrases.length, ms, reads,
      });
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
  const sum: Score = {
    hits: 0, phrases: 0, found: 0, expected: 0, accented: { found: 0, expected: 0 }, extra: 0, junk: 0, ms: 0,
    reads: Array<number>(repeats).fill(0), terms: { found: 0, expected: 0, wrong: 0, extra: 0 },
    identifiers: { found: 0, expected: 0 },
  };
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
      sum.terms.found += score.terms.found;
      sum.terms.expected += score.terms.expected;
      sum.terms.wrong += score.terms.wrong;
      sum.terms.extra += score.terms.extra;
      sum.identifiers.found += score.identifiers.found;
      sum.identifiers.expected += score.identifiers.expected;
      sum.ms += score.ms;
      score.reads.forEach((ms, i) => { sum.reads[i] = sum.reads[i]! + ms; });
    }
  }
  return sum;
}

interface Group {
  cases: Fixture[];
  runs: Record<string, Run>;
}

function startup(run: Run): string {
  const ready = run.startupMs === undefined ? '' : `${run.selected} in ${Math.round(run.startupMs)} ms`;
  return run.error ? `**Unavailable** (${run.error})${ready ? ' · ' + ready : ''}` : ready;
}

const ratio = (hits: number, count: number) => count ? `${hits}/${count}` : '—';
type Metric = [string, (score: Score) => string | number];
const metrics: Metric[] = [
  ['Search phrases', s => ratio(s.hits, s.phrases)],
  ['Exact words', s => ratio(s.found, s.expected)],
  ['Accented', s => ratio(s.accented.found, s.accented.expected)],
  ['Extra words', s => s.extra],
  ['Junk lines', s => s.junk],
  ['Read (ms)', s => Math.round(s.ms)],
];

const exactMetrics: Metric[] = [
  ['Exact terms', s => ratio(s.terms.found, s.terms.expected)],
  ['Identifiers', s => ratio(s.identifiers.found, s.identifiers.expected)],
  ['Wrong terms', s => s.terms.expected ? s.terms.wrong : '—'],
  ['Extra terms', s => s.terms.expected ? s.terms.extra : '—'],
  ['Reads (ms)', s => s.reads.map(Math.round).join(' / ')],
];

export function comparisonTables(groups: Group[]): string {
  const names = Object.keys(groups[0]!.runs);
  const totals = names.map(name => total(groups.map(g => g.runs[name]!)));
  const baseline = totals[names.indexOf('Windows OCR')];
  const exact = groups.some(group => group.cases.some(entry => entry.exact));
  const columns = exact ? [...metrics, ...exactMetrics] : metrics;
  const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
  const labels = exact ? ['Screenshot', 'Path'] : ['Screenshot'];
  const lines = [
    row(['Total', ...names]),
    row(['---', ...names.map(() => '---:')]),
    ...columns.map(([label, value]) => row([label, ...totals.map(s => s ? value(s) : 'Incomplete')])),
    ...(exact && baseline?.ms ? [row(['Relative to Windows OCR', ...totals.map(s =>
      s ? `${(s.ms / baseline.ms).toFixed(3)}×` : 'Incomplete')])] : []),
    '',
    exact ? 'Identifiers are a subset of exact terms. A dash means the check does not apply.'
      : 'Each cell below shows **Windows OCR · Tesseract**. A dash means no expected phrases or accented words.',
    '',
    `Times are means of ${repeats} reads after one warm-up per engine and language group. The first timed read supplies the scores.`,
    'Total read time sums the means before rounding. Startup is separate.',
  ];
  for (const { cases, runs } of groups) {
    lines.push('',
      `## Reading order ${cases[0]!.languages.join('+')}`, '',
      ...names.map(name => `- ${name} — ${startup(runs[name]!)}`), '',
      row([...labels, ...columns.map(([label]) => label)]),
      row([...labels.map(() => '---'), ...columns.map(() => '---:')]));
    for (const { file } of cases) {
      const cells = names.map(name => {
        const score = runs[name]!.scores.get(file);
        return columns.map(([, value]) => score ? value(score) : 'n/a');
      });
      if (exact) {
        names.forEach((name, i) => lines.push(row([file, name, ...cells[i]!])));
      } else {
        lines.push(row([file, ...columns.map((_, i) => cells.map(values => values[i]).join(' · '))]));
      }
    }
    for (const name of names) {
      const missed = runs[name]!.missed;
      if (missed.length) lines.push('', `${name} missed ${missed.join(', ')}.`);
    }
  }
  return lines.join('\n');
}
