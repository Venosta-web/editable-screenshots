import { describe, expect, it } from 'vitest';
import { paletteEntry, sameStepStyle, stepPalette } from '../src/stepStyle';

describe('paletteEntry', () => {
  it('finds a palette pair whatever the letter case, and nothing for custom colours', () => {
    expect(paletteEntry({ fill: '#E03131', ink: '#FFFFFF' })).toBe('red');
    expect(paletteEntry({ fill: '#e03131', ink: '#000000' })).toBeNull();
  });

  it('has one entry per pair', () => {
    expect(new Set(stepPalette.map(({ colours }) => `${colours.fill}${colours.ink}`)).size).toBe(stepPalette.length);
  });
});

describe('sameStepStyle', () => {
  it('compares size and both colours', () => {
    const style = { size: 'medium', fill: '#e03131', ink: '#ffffff' } as const;
    expect(sameStepStyle(style, { ...style, fill: '#E03131' })).toBe(true);
    expect(sameStepStyle(style, { ...style, size: 'large' })).toBe(false);
    expect(sameStepStyle(style, { ...style, ink: '#000000' })).toBe(false);
  });
});
