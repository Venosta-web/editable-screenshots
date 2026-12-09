// The Step style: how big a Step marker is and which two colours it has (ADR 0004). Nothing here touches
// Obsidian or the DOM.

export type StepSize = 'small' | 'medium' | 'large';

export const stepSizes: StepSize[] = ['small', 'medium', 'large'];

// Radius at the reference width. Medium is the one size every Step marker had before 0.4.
export const stepRadii: Record<StepSize, number> = { small: 10, medium: 14, large: 20 };

export interface StepColours {
  /** The circle. */
  fill: string;
  /** The number and the ring around the circle. */
  ink: string;
}

export interface StepStyle extends StepColours {
  size: StepSize;
}

export type PaletteId = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'black';

// Pairs, so the number always stays readable on its circle.
export const stepPalette: { id: PaletteId; colours: StepColours }[] = [
  { id: 'red', colours: { fill: '#e03131', ink: '#ffffff' } },
  { id: 'orange', colours: { fill: '#e8590c', ink: '#ffffff' } },
  { id: 'yellow', colours: { fill: '#fcc419', ink: '#212529' } },
  { id: 'green', colours: { fill: '#2f9e44', ink: '#ffffff' } },
  { id: 'blue', colours: { fill: '#1971c2', ink: '#ffffff' } },
  { id: 'black', colours: { fill: '#212529', ink: '#ffffff' } },
];

export const defaultStepStyle: StepStyle = { size: 'medium', fill: '#e03131', ink: '#ffffff' };

const colourPattern = /^#[0-9a-f]{6}$/i;

export function isColour(value: unknown): value is string {
  return typeof value === 'string' && colourPattern.test(value);
}

export function isStepSize(value: unknown): value is StepSize {
  return typeof value === 'string' && stepSizes.some((size) => size === value);
}

export function sameColours(a: StepColours, b: StepColours): boolean {
  return a.fill.toLowerCase() === b.fill.toLowerCase() && a.ink.toLowerCase() === b.ink.toLowerCase();
}

export function sameStepStyle(a: StepStyle, b: StepStyle): boolean {
  return a.size === b.size && sameColours(a, b);
}

// The palette entry with these colours, or null for custom colours.
export function paletteEntry(colours: StepColours): PaletteId | null {
  return stepPalette.find((entry) => sameColours(entry.colours, colours))?.id ?? null;
}

export function stepStyleOf(style: StepStyle): StepStyle {
  return { size: style.size, fill: style.fill, ink: style.ink };
}
