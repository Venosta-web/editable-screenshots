/**
 * The notes whose images the Add Frame picker offers as Note images: the note the editor was opened from or, failing
 * that, the active note if it embeds the Screenshot, or else every Embedding note of the Screenshot.
 */
export function framePickerNotes(openedFrom: string | null, active: string | null, embeddingNotes: readonly string[]): string[] {
  if (openedFrom) return [openedFrom];
  if (active && embeddingNotes.includes(active)) return [active];
  return [...new Set(embeddingNotes)].sort((a, b) => a.localeCompare(b));
}

/** Each item listed once, under the first group that has it; groups keep their order, empty ones included. */
export function listOnce<G extends { items: readonly unknown[] }>(groups: readonly G[], keyOf: (item: G['items'][number]) => string): G[] {
  const seen = new Set<string>();
  return groups.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const key = keyOf(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  }));
}
