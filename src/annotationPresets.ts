import {
  formatFor, markOrder, readAnnotations, supportsAnnotations, type Annotations, type Item, type Size,
} from './marks';

export type Component = 'crop' | 'margins' | Item['type'];

/** Coordinates belong to the full Original. A layout never needs the image, its path or its review. */
export interface AnnotationLayout extends Size {
  state: Annotations;
}

export interface AnnotationPreset extends AnnotationLayout {
  name: string;
}

export interface PresetLibrary {
  list(): readonly AnnotationPreset[];
  save(presets: AnnotationPreset[]): Promise<void>;
}

export function componentsOf(state: Annotations): Map<Component, number> {
  const counts = new Map<Component, number>();
  if (state.crop) counts.set('crop', 1);
  if (state.margins) counts.set('margins', 1);
  for (const type of markOrder) {
    const count = state.marks.filter((mark) => mark.type === type).length;
    if (count) counts.set(type, count);
  }
  if (state.textAreas.length) counts.set('text', state.textAreas.length);
  return counts;
}

export function layoutOf(source: Annotations, { width, height }: Size, include: readonly Component[]): AnnotationLayout {
  const state: Annotations = {
    version: 1,
    crop: include.includes('crop') ? source.crop : null,
    ...(include.includes('margins') && source.margins ? { margins: source.margins } : {}),
    marks: source.marks.filter(({ type }) => include.includes(type)),
    textAreas: include.includes('text') ? source.textAreas : [],
  };
  state.version = formatFor(state);
  return { width, height, state: structuredClone(state) };
}

/** Reject an incomplete layout as a unit. In particular, never silently drop one of its masks. */
export function readLayout(value: unknown): AnnotationLayout | undefined {
  if (!value || typeof value !== 'object') return;
  const { width, height, state: raw } = value as AnnotationLayout;
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1 ||
      !supportsAnnotations(raw) || !Array.isArray(raw.marks) || !Array.isArray(raw.textAreas)) return;
  const state = readAnnotations(JSON.stringify(raw), { width, height });
  if ((raw.crop === null) !== (state.crop === null) || state.marks.length !== raw.marks.length ||
      state.textAreas.length !== raw.textAreas.length || !componentsOf(state).size ||
      state.marks.some((mark) => 'w' in mark && (mark.w <= 0 || mark.h <= 0))) return;
  state.version = formatFor(state);
  return { width, height, state };
}

export function readPresets(value: unknown): AnnotationPreset[] {
  const presets: AnnotationPreset[] = [];
  if (!Array.isArray(value)) return presets;
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== 'object' || !('name' in entry) || typeof entry.name !== 'string') continue;
    const name = entry.name.trim();
    if (!name || presets.some((preset) => preset.name.toLowerCase() === name.toLowerCase())) continue;
    const layout = readLayout(entry);
    if (layout) presets.push({ name, ...layout });
  }
  return presets;
}
