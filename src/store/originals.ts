// Folder changes must not treat a folder name or a .json extension as proof of ownership.
import { baseName, isScreenshotPath, isVaultFolderPath, parentPath, validFolderName } from '../files';
import { parseComparison } from '../comparison';
import { ownsVersionsFolder } from './details';
import { editingFormatVersion, markFields, pixelations, readAnnotations, readRecord } from '../marks';
import { readSequence, supportsEditingFormat } from '../sequence';
import { sequenceRecordIn } from './layout';
import type { Storage } from './ports';

export interface OriginalGroup {
  record: string;
  text: string;
  images: string[];
  /** Empty for a still. For a sequence only the frames with reversible pixelation are selected. */
  clearFrames: { id: string; index: number }[];
  count: number;
}

/** Evidence for the user only. Never use a path from a problem report as a write target. */
export interface FileIssue {
  reason: 'newer' | 'unsupported' | 'invalid' | 'missingImage' | 'ambiguous' | 'missingRecord' | 'missingFrames'
    | 'access' | 'changed' | 'render' | 'write' | 'unconfirmed';
  file?: string;
  missing?: { number: number; file: string }[];
}

// Only diagnose a newer format from an explicit version. Arbitrary JSON can share an Originals folder.
export function rejectedFormat(text: string): FileIssue {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { reason: 'invalid' };
  }
  if (!raw || typeof raw !== 'object') return { reason: 'invalid' };
  const { frames } = raw as { frames?: unknown };
  let unsupported = false;
  const entries: unknown[] = Array.isArray(frames) ? frames : [];
  for (const entry of [raw, ...entries]) {
    if (!entry || typeof entry !== 'object') continue;
    const { version, marks, frames: sequenceFrames } = entry as { version?: unknown; marks?: unknown; frames?: unknown };
    if (!Array.isArray(marks) && !Array.isArray(sequenceFrames)) continue;
    if (typeof version === 'number' && Number.isInteger(version) && version > editingFormatVersion) {
      return { reason: 'newer' };
    }
    if (Array.isArray(marks) && marks.some((mark: unknown) => {
      const type = (mark as { type?: unknown } | null)?.type;
      return typeof type === 'string' && !Object.hasOwn(markFields, type);
    })) unsupported = true;
  }
  return { reason: unsupported ? 'unsupported' : 'invalid' };
}

const unbounded = { width: Infinity, height: Infinity };
const stem = (path: string) => baseName(path).replace(/\.[^.]+$/, '');
const folded = (name: string) => name.normalize().toLowerCase();
const join = (folder: string, name: string) => folder ? folder + '/' + name : name;

function still(record: string, text: string, images: string[]): OriginalGroup | 'empty' | null {
  if (!supportsEditingFormat(text)) return null;
  const raw = JSON.parse(text) as Record<string, unknown>;
  if ('comparison' in raw) {
    const comparison = parseComparison(raw);
    if (!comparison || Object.keys(raw).some(key => !['version', 'comparison', 'fingerprint', 'startingNumber'].includes(key))) return null;
    const count = comparison.sides.some(side => !side.burned && pixelations(side.state).length) ? 1 : 0;
    return { record, text, images, count, clearFrames: [] };
  }
  if (!Array.isArray(raw.marks) || Object.keys(raw).some((key) =>
    !['version', 'startingNumber', 'crop', 'margins', 'marks', 'textAreas', 'fingerprint', 'burned'].includes(key))) return null;
  const state = readAnnotations(text, unbounded);
  const { fingerprint, burned } = readRecord(text);
  // Unversioned records predate fingerprints. Require recognizable editing data even for those.
  if (state.marks.length !== raw.marks.length || ('fingerprint' in raw && !fingerprint)
    || ('burned' in raw && typeof raw.burned !== 'boolean')) return null;
  if (!state.marks.length && !state.crop && !state.textAreas.length && !fingerprint) return 'empty';
  const count = !burned && pixelations(state).length ? 1 : 0;
  return { record, text, images, count, clearFrames: [] };
}

function sequence(record: string, text: string): OriginalGroup | null {
  if (!supportsEditingFormat(text)) return null;
  const data = readSequence(text);
  if (!data) return null;
  const raw = JSON.parse(text) as { frames: { marks?: unknown; burned?: unknown }[] };
  // The normal reader salvages damaged sequences. A move or batch rewrite requires the complete set.
  if (Object.keys(raw).some((key) => !['version', 'startingNumber', 'interval', 'fingerprint', 'frames'].includes(key))
    || ('fingerprint' in raw && !data.fingerprint) || data.frames.length !== raw.frames.length) return null;
  for (const [i, frame] of raw.frames.entries()) {
    if (!Array.isArray(frame.marks) || frame.marks.length !== data.frames[i]?.state.marks.length
      || ('burned' in frame && typeof frame.burned !== 'boolean')
      || Object.keys(frame).some((key) => !['id', 'original', 'marks', 'crop', 'margins', 'textAreas', 'burned', 'source'].includes(key))) return null;
  }
  const images = data.frames.map((frame) => join(parentPath(record), frame.original));
  const clearFrames = data.frames.flatMap((frame, index) =>
    !frame.burned && pixelations(frame.state).length ? [{ id: frame.id, index }] : []);
  return { record, text, images, clearFrames, count: clearFrames.length };
}

/** One inventory shared by destination validation, migration and the privacy check. */
export async function inspectOriginals(storage: Storage, folder: string) {
  const { files, folders } = await storage.list(folder);
  const other = new Set([...files, ...folders]);
  const groups: OriginalGroup[] = [];
  const issues = new Map<string, FileIssue>();
  const images = new Map<string, string[]>();
  for (const file of files) {
    if (!isScreenshotPath(file)) continue;
    const name = stem(file);
    images.set(name, [...(images.get(name) ?? []), file]);
  }
  for (const record of files) {
    if (!record.endsWith('.json')) continue;
    const candidates = images.get(stem(record)) ?? [];
    // Keep an unreadable record in both the privacy report and the set of files we must leave in place.
    const text = await storage.read(record).catch(() => null);
    const group = text === null ? null : still(record, text, candidates);
    // An empty legacy marks list contains no pixelation and proves no ownership.
    if (!group) {
      issues.set(record, text === null ? { reason: 'access' } : rejectedFormat(text));
      continue;
    }
    if (candidates.length !== 1) {
      issues.set(record, { reason: candidates.length ? 'ambiguous' : 'missingImage' });
      continue;
    }
    if (group === 'empty') continue;
    groups.push(group);
    other.delete(record);
    for (const image of group.images) other.delete(image);
  }
  const versions: string[] = [];
  for (const frames of folders) {
    if (frames.endsWith('.versions') && isScreenshotPath(frames.slice(0, -'.versions'.length))
      && await ownsVersionsFolder(storage, frames).catch(() => false)) {
      versions.push(frames);
      other.delete(frames);
      continue;
    }
    if (!frames.endsWith('.frames')) continue;
    const record = sequenceRecordIn(frames);
    const inside = await storage.list(frames).catch(() => null);
    if (!inside) {
      issues.set(frames, { reason: 'access' });
      continue;
    }
    const members = new Set(inside.files);
    if (!members.has(record)) {
      issues.set(frames, { reason: 'missingRecord', file: record });
      continue;
    }
    const text = await storage.read(record).catch(() => null);
    const group = text === null ? null : sequence(record, text);
    if (!group) {
      issues.set(record, text === null ? { reason: 'access' } : rejectedFormat(text));
      continue;
    }
    const missing = group.images.flatMap((file, index) => members.has(file) ? [] : [{ file, number: index + 1 }]);
    if (missing.length) {
      issues.set(record, { reason: 'missingFrames', missing });
      continue;
    }
    groups.push(group);
    other.delete(frames);
    members.delete(record);
    for (const image of group.images) members.delete(image);
    for (const extra of [...members, ...inside.folders]) other.add(extra);
  }
  return { groups, versions, issues, other: [...other] };
}

/** A single name applies throughout the vault. Refuse even a distant collision before changing file eligibility. */
export async function folderConflict(storage: Storage, name: string): Promise<string | null> {
  const key = folded(name);
  if (!validFolderName(name) || name.endsWith('.') || !isVaultFolderPath(name)
    || [...storage.skippedFolders].some((skip) => folded(skip) === key)) return name;
  async function check(folder: string): Promise<string | null> {
    const { files, folders } = await storage.list(folder);
    const file = files.find((path) => folded(baseName(path)) === key);
    if (file) return file;
    for (const path of folders) {
      const part = baseName(path);
      if (!folder && storage.skippedFolders.has(part)) continue;
      if (folded(part) === key) {
        if (part !== name) return path;
        const { groups, versions, other } = await inspectOriginals(storage, path);
        if ((!groups.length && !versions.length) || other.length) return path;
      }
      const conflict = await check(path);
      if (conflict) return conflict;
    }
    return null;
  }
  return check('');
}

export interface MoveResult {
  moved: number;
  conflicts: number;
  failed: number;
  unresolved: string[];
}

async function moveGroup(storage: Storage, group: OriginalGroup, source: string, target: string): Promise<boolean> {
  const sequence = parentPath(group.record) !== source;
  const destination = sequence ? join(target, baseName(parentPath(group.record))) : target;
  if (sequence && await storage.exists(destination)) return false;
  const paths = [...group.images, group.record];
  const moved: [string, string][] = [];
  if (await storage.read(group.record) !== group.text) return false;
  if (sequence) await storage.mkdir(destination);
  try {
    for (const from of paths) {
      const to = join(destination, baseName(from));
      if (from === group.record && await storage.read(from) !== group.text) throw new Error('Editing record changed during the move');
      if (await storage.exists(to)) throw new Error('Destination changed during the move');
      await storage.rename(from, to);
      moved.push([from, to]);
    }
    return true;
  } catch (error) {
    // Roll back only our own files. Never overwrite a change that arrived during the move.
    for (const [from, to] of moved.reverse()) {
      try {
        if (!await storage.exists(from)) await storage.rename(to, from);
      } catch (rollbackError) {
        console.error('Editable Screenshots: could not return ' + to, rollbackError);
      }
    }
    if (sequence) await pruneEmpty(storage, destination);
    throw error;
  }
}

// Stills share a marks record across extensions. A sequence owns the WebP name and its Frames folder,
// so shot.png and shot.frames can travel together, but shot.webp cannot claim both editing formats.
function moveKeys(path: string): string[] {
  const name = folded(baseName(path));
  if (name.endsWith('.frames')) return [name, stem(name) + '.webp'];
  return isScreenshotPath(name) ? [name, stem(name) + '.json'] : [name];
}

export async function moveGroups(storage: Storage, folders: string[], name: string): Promise<MoveResult> {
  const result: MoveResult = { moved: 0, conflicts: 0, failed: 0, unresolved: [] };
  for (const folder of folders) {
    const target = join(parentPath(folder), name);
    try {
      const { groups, versions, other } = await inspectOriginals(storage, folder);
      result.unresolved.push(...other);
      if (!groups.length && !versions.length) continue;
      const created = !await storage.exists(target);
      if (created) await storage.mkdir(target);
      const contents = await storage.list(target);
      const taken = new Set([...contents.files, ...contents.folders].flatMap(moveKeys));
      for (const group of groups) {
        const frames = parentPath(group.record);
        const keys = moveKeys(frames === folder ? group.images[0]! : frames);
        try {
          if (keys.some(key => taken.has(key)) || !await moveGroup(storage, group, folder, target)) {
            result.conflicts++;
            result.unresolved.push(group.record);
            continue;
          }
          for (const key of keys) taken.add(key);
          result.moved += group.images.length;
          if (frames !== folder) await pruneEmpty(storage, frames);
        } catch (error) {
          result.failed++;
          result.unresolved.push(group.record);
          console.error('Editable Screenshots: could not move ' + group.record, error);
        }
      }
      // Reviews can exist without any saved marks. Recheck ownership just before moving the folder.
      for (const path of versions) {
        const to = join(target, baseName(path));
        if (await storage.exists(to) || !await ownsVersionsFolder(storage, path)) {
          result.conflicts++;
          result.unresolved.push(path);
        } else await storage.rename(path, to);
      }
      if (created) await pruneEmpty(storage, target);
      await pruneEmpty(storage, folder);
    } catch (error) {
      result.failed++;
      result.unresolved.push(folder);
      console.error('Editable Screenshots: could not move Originals in ' + folder, error);
    }
  }
  return result;
}

async function pruneEmpty(storage: Storage, folder: string): Promise<void> {
  const { files, folders } = await storage.list(folder);
  if (!files.length && !folders.length) await storage.removeFolder(folder);
}
