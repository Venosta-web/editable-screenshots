import { describe, expect, it } from 'vitest';
import { inIndexedFolders, minimalChange, normalizeFolder, tidyFolders } from '../src/ocr/scope';

describe('inIndexedFolders', () => {
  it('matches notes at any depth below an Indexed folder', () => {
    expect(inIndexedFolders('Guides/NAS/QNAP.md', ['Guides'])).toBe(true);
    expect(inIndexedFolders('Guides.md', ['Guides'])).toBe(false);
    expect(inIndexedFolders('GuidesOld/x.md', ['Guides'])).toBe(false);
    expect(inIndexedFolders('x.md', ['/'])).toBe(true);
    expect(inIndexedFolders('x.md', [])).toBe(false);
  });
});

describe('tidyFolders', () => {
  it('drops duplicates and folders inside another one', () => {
    expect(tidyFolders(['/Guides/', 'Guides/NAS', 'Archive', 'Guides'])).toEqual(['Archive', 'Guides']);
  });
  it('keeps only the whole vault when it is chosen', () => {
    expect(tidyFolders(['Guides', ''])).toEqual(['/']);
    expect(normalizeFolder(' / ')).toBe('/');
  });
});

describe('minimalChange', () => {
  it('replaces only what differs', () => {
    expect(minimalChange('a\nb\nc', 'a\nb\nX\nc')).toEqual({ start: 4, end: 4, text: 'X\n' });
    expect(minimalChange('same', 'same')).toBeNull();
    const change = minimalChange('abcdef', 'abXYef');
    expect(change).toEqual({ start: 2, end: 4, text: 'XY' });
  });
});
