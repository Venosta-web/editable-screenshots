// A local edit publishes one new attachment and changes only the chosen embeds in one note (ADR 0023).
import { stillSelected, type EmbedTarget, type ScreenshotUsage } from './embeds';
import { afterRedirect, locateCaption, type Caption } from './caption';
import { baseName } from './files';
import { embedLinksAt, noteEmbeds, splitImageText, type Resolve } from './imageText';
import type { NoteEmbed, NotesPort } from './notes';
import type { EditedScreenshot, ScreenshotStore } from './store/store';

export type EditScope = 'occurrence' | 'note' | 'everywhere';
export class EmbedChanged extends Error {}

/** Prefer the smallest scope when two local choices would affect the same single embed. */
export function editScopes(usage: ScreenshotUsage): EditScope[] {
  const scopes: EditScope[] = [];
  const { selected } = usage;
  if (selected && usage.total > 1) {
    scopes.push('occurrence');
    const here = usage.notes.find(({ occurrences }) => occurrences.includes(selected));
    if (here && here.occurrences.length > 1 && usage.notes.length > 1) scopes.push('note');
  }
  scopes.push('everywhere');
  return scopes;
}

// Keep wiki aliases, dimensions, Markdown alt text, angle brackets, fragments and titles verbatim.
// The copy lives beside the shared file, so a relative link can keep its directory.
function linkToCopy(original: string, copy: string, resolve: Resolve): string {
  const embed = embedLinksAt(original)[0];
  if (!embed?.destination) throw new EmbedChanged();
  const { wiki, destination, start } = embed;
  const end = start + destination.length;
  const folder = destination.slice(0, destination.lastIndexOf('/') + 1);
  const encode = (name: string) => wiki ? name : encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29');
  for (const link of [folder + encode(baseName(copy)), copy.split('/').map(encode).join('/')]) {
    const updated = original.slice(0, start) + link + original.slice(end);
    const parsed = embedLinksAt(updated)[0];
    if (parsed && resolve(parsed.link) === copy) return updated;
  }
  throw new EmbedChanged();
}

function redirect(
  text: string, target: EmbedTarget, scope: Exclude<EditScope, 'everywhere'>, source: string, copy: string, resolve: Resolve,
): string {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(newline);
  const current = noteEmbeds(lines).filter(({ link }) => resolve(link) === source);
  const selected = stillSelected(target, current);
  if (!selected) throw new EmbedChanged();
  // Right to left so a longer filename cannot shift the next column on the same line.
  const changes: NoteEmbed[] = scope === 'note' ? current : [selected];
  for (const { line, ch, original } of changes.reverse()) {
    const before = lines[line]!;
    lines[line] = before.slice(0, ch) + linkToCopy(original, copy, resolve) + before.slice(ch + original.length);
  }
  return splitImageText(text, lines.join(newline), resolve, source, copy);
}

export async function saveLocalEdit(
  store: ScreenshotStore, notes: NotesPort, source: string, edited: EditedScreenshot,
  target: EmbedTarget, scope: Exclude<EditScope, 'everywhere'>, caption?: Caption,
): Promise<string> {
  if (!store.isScreenshot(source) || !target.selected) throw new EmbedChanged();
  if (edited.replacement) await store.checkReplacement(source, edited.replacement);
  const dot = source.lastIndexOf('.');
  const extension = edited.frames.length > 1 ? '.webp' : source.slice(dot);
  let copy: string;
  let number = 1;
  do {
    copy = source.slice(0, dot) + ' ' + number++ + extension;
  } while (!(await store.canCreateDraft(copy)));

  // An unsuccessful local Redaction must not burn pixels into the session's shared Shot on retry.
  const frames = edited.frames.map(({ shot, state }) => ({ shot: store.copyOf(shot), state }));
  const resolve: Resolve = (link) => {
    const path = notes.resolve(link, target.note);
    return path && store.isScreenshot(path) ? path : null;
  };
  try {
    await store.saveDraft(copy, { frames, interval: edited.interval, startingNumber: edited.startingNumber }, async () => {
      if (edited.replacement) await store.checkReplacement(source, edited.replacement);
      const changed = await notes.process(target.note, (text) => {
        const location = caption && locateCaption(text, target, source, resolve);
        const updated = redirect(text, target, scope, source, copy, resolve);
        return location && caption ? afterRedirect(updated, location.index, copy, resolve, caption) : updated;
      });
      if (!changed) throw new EmbedChanged();
    });
    return copy;
  } finally {
    // copyOf borrows the session bitmap until applying a Redaction replaces it.
    frames.forEach(({ shot }, i) => {
      if (shot.image !== edited.frames[i]!.shot.image) shot.image.close();
    });
  }
}
