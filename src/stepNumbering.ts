import type { Annotations } from './marks';

export function isStartingNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** One start for the whole Screenshot. Omit the default to keep older records compatible (ADR 0022). */
export function numbering(value: unknown): { startingNumber?: number } {
  return isStartingNumber(value) && value !== 1 ? { startingNumber: value } : {};
}

/** A Crop can hide a Step marker but never removes it from the count. */
export function stepCount(state: Annotations): number {
  return state.marks.filter((mark) => mark.type === 'step').length;
}
