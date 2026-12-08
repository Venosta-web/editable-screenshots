// Which notes get Image text sections: those in an Indexed folder. Nothing here touches Obsidian.

/** `/` stands for the whole vault. */
export const wholeVault = '/';

export function normalizeFolder(folder: string): string {
  const trimmed = folder.trim().replace(/^\/+|\/+$/g, '');
  return trimmed || wholeVault;
}

/** Whether a note lies in one of the Indexed folders, at any depth. */
export function inIndexedFolders(notePath: string, folders: readonly string[]): boolean {
  return folders.some((folder) => folder === wholeVault || notePath.startsWith(`${folder}/`));
}

/** The folders without duplicates and without folders inside another one, sorted. */
export function tidyFolders(folders: readonly string[]): string[] {
  const unique = [...new Set(folders.map(normalizeFolder))].sort();
  if (unique.includes(wholeVault)) return [wholeVault];
  return unique.filter((folder) => !unique.some((other) => other !== folder && folder.startsWith(`${other}/`)));
}

/** The smallest change that turns `from` into `to`: where it starts and ends in `from`, and what goes there. */
export function minimalChange(from: string, to: string): { start: number; end: number; text: string } | null {
  if (from === to) return null;
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let fromEnd = from.length;
  let toEnd = to.length;
  while (fromEnd > start && toEnd > start && from[fromEnd - 1] === to[toEnd - 1]) {
    fromEnd--;
    toEnd--;
  }
  return { start, end: fromEnd, text: to.slice(start, toEnd) };
}
