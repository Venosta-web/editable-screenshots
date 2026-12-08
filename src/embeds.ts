// Redrawing the embeds of a Screenshot that changed. Obsidian keeps an embedded image on the address it
// rendered it with and does not redraw it when the file is modified, so a saved Screenshot would keep
// showing its old pixels until the note is opened again.

// Obsidian ends the address of a vault file with `?<mtime>`, so the browser fetches it again once it changes.
function withoutQuery(src: string): string {
  const query = src.indexOf('?');
  return query === -1 ? src : src.slice(0, query);
}

/**
 * The address an image should show now: `fresh` when the image shows the same file at an older
 * modification time, otherwise null. `fresh` is the file's current `vault.getResourcePath`.
 */
export function refreshedSource(current: string | null, fresh: string): string | null {
  if (!current || current === fresh) return null;
  return withoutQuery(current) === withoutQuery(fresh) ? fresh : null;
}

/**
 * Points every image in these windows that shows the file behind `fresh` at its current version:
 * embeds in reading view and live preview, page previews and Canvas alike. Returns how many changed.
 */
export function refreshImages(docs: Iterable<Document>, fresh: string): number {
  let refreshed = 0;
  for (const doc of docs) {
    for (const image of Array.from(doc.querySelectorAll('img'))) {
      const src = refreshedSource(image.getAttribute('src'), fresh);
      if (!src) continue;
      image.setAttribute('src', src);
      refreshed++;
    }
  }
  return refreshed;
}
