import type { Mark, Rect } from './marks';

/** One dimming level per Frame. Each rectangle carries it so a copied area is self-contained. */
export interface Spotlight extends Rect {
  type: 'spotlight';
  intensity: number;
}

export const defaultDimming = 50;
export const minDimming = 10;
export const maxDimming = 85;

export function spotlightIntensity(marks: readonly Mark[]): number | undefined {
  return marks.find((mark) => mark.type === 'spotlight')?.intensity;
}

export function readSpotlight(value: Record<string, unknown>): Spotlight | null {
  const { x, y, w, h, intensity } = value;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || w <= 0 || h <= 0 || value.margin !== undefined ||
      typeof intensity !== 'number' || !Number.isInteger(intensity) || intensity < minDimming || intensity > maxDimming) return null;
  return { type: 'spotlight', x, y, w, h, intensity };
}
