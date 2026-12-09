import type { StepSize } from './stepStyle';

export type LineTool = 'highlight' | 'arrow';

export interface LineStyle {
  size: StepSize;
  colour: string;
}

export const defaultLineStyle: LineStyle = { size: 'medium', colour: '#e03131' };
export const lineWidths: Record<StepSize, number> = { small: 2, medium: 3, large: 4.5 };
export const arrowHeads: Record<StepSize, number> = { small: 12, medium: 16, large: 22 };
export const arrowHeadAngle = 0.45;

export function sameLineStyle(a: LineStyle, b: LineStyle): boolean {
  return a.size === b.size && a.colour.toLowerCase() === b.colour.toLowerCase();
}

export function lineStyleOf({ size, colour }: LineStyle): LineStyle {
  return { size, colour };
}
