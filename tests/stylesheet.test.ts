import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ''));

describe('styles.css', () => {
  // Obsidian's plugin review warns about :has() because of broad selector invalidation.
  // Panels mirror their state onto the workspace as classes instead.
  it('uses no :has() selector', () => {
    const lines = css.split('\n').flatMap((line, index) => /:has\s*\(/.test(line) ? [`${index + 1}: ${line.trim()}`] : []);
    expect(lines).toEqual([]);
  });
});
