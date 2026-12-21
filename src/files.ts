// Image file types, vault path parts and what a pasted screenshot is called. Nothing here touches Obsidian.

export const screenshotTypes = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'],
]);
/** The MIME type an image file has by its extension; PNG for anything unknown. */
export function imageType(path: string): string {
  return screenshotTypes.get(path.slice(path.lastIndexOf('.') + 1).toLowerCase()) ?? 'image/png';
}

export const pastedExtensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);

// Obsidian's own name for a pasted image.
export const pastedImageName = /^Pasted image \d{14}( \d+)?$/;

// The name Obsidian would give an image pasted at this local time, as `Pasted image YYYYMMDDHHmmss`.
export function pastedImageBaseName(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`
    + `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `Pasted image ${stamp}`;
}

const forbiddenCharacters = ['\\', '/', ':', '*', '?', '"', '<', '>', '|', '#', '^', '[', ']'];

export function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function isScreenshotPath(path: string): boolean {
  const extension = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1).toLowerCase() : '';
  return screenshotTypes.has(extension);
}

// A folder name for Originals: one path segment, no characters Obsidian or Windows refuse.
export function validFolderName(name: string): boolean {
  const trimmed = name.trim();
  return Boolean(trimmed) && trimmed !== '.' && trimmed !== '..' && trimmed === name
    && !forbiddenCharacters.some((character) => trimmed.includes(character));
}

// A remembered folder is a relative vault path, including any parent names supplied by Obsidian.
export function isVaultFolderPath(path: unknown): path is string {
  return typeof path === 'string' && !path.includes('\\') && !path.includes('\0')
    && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

export function fileNamePart(text: string): string {
  return text.replace(/[*_`]/g, '').split('').filter((character) => !forbiddenCharacters.includes(character)).join('')
    .replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '');
}

// Headings by line, skipping frontmatter and fenced code, where `# ` starts a comment instead.
export function headingLines(lines: string[]): Map<number, string> {
  const headings = new Map<number, string>();
  let fence: string | null = null;
  let start = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((text, index) => index > 0 && text.trim() === '---');
    if (end > 0) start = end + 1;
  }
  for (let index = start; index < lines.length; index++) {
    const text = lines[index] ?? '';
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const heading = /^#{1,6}[ \t]+(.+?)[ \t#]*$/.exec(text);
    if (heading?.[1]) headings.set(index, heading[1]);
  }
  return headings;
}

// `<Note title> – <Heading>` after the nearest heading above the image, or the note title alone.
export function screenshotBaseName(noteTitle: string, markdown: string, line: number): string {
  const title = fileNamePart(noteTitle) || 'Screenshot';
  const lines = markdown.split('\n');
  const headings = headingLines(lines);
  for (let index = Math.min(line, lines.length - 1); index >= 0; index--) {
    const heading = headings.get(index);
    if (heading === undefined) continue;
    const section = fileNamePart(heading);
    return section && section !== title ? `${title} – ${section}` : title;
  }
  return title;
}
