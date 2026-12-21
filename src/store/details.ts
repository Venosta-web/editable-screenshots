import { fingerprintOf } from '../fingerprint';
import { isScreenshotPath, parentPath } from '../files';
import { isInOriginalsFolder, originalPaths, versionsFolder } from './layout';
import type { Storage, StoreSettings } from './ports';

export interface ReviewStatus {
  reviewedOn?: string;
  outdated?: boolean;
}

export interface NamedVersion {
  id: string;
  name: string;
  fingerprint: string;
  needsReview: boolean;
  /** A reviewer found sensitive content. Keep needsReview set so older editors also block reuse. */
  sensitive?: true;
}

export interface ScreenshotDetails extends ReviewStatus {
  format: 1;
  revision?: string;
  /** Helps identify a rename reported as a delete followed by a create for an unedited image. */
  fingerprint?: string;
  versions: NamedVersion[];
}

export class DetailsChanged extends Error {}
export class VersionNameTaken extends Error {}
export class VersionNeedsReview extends Error {}

function validDate(date: string): boolean {
  return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date;
}

function validName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 120 && name === name.trim()
    && !/\p{Cc}/u.test(name);
}

function validVersion(value: NamedVersion): boolean {
  return !!value && typeof value.id === 'string' && /^[a-f0-9]{32}$/.test(value.id)
    && validName(value.name) && typeof value.needsReview === 'boolean'
    && (value.sensitive === undefined || value.sensitive === true)
    && typeof value.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(value.fingerprint);
}

function parse(text: string): ScreenshotDetails {
  const data = JSON.parse(text) as ScreenshotDetails;
  if (data?.format !== 1 || typeof data.revision !== 'string'
    || (data.reviewedOn !== undefined && !validDate(data.reviewedOn))
    || (data.outdated !== undefined && typeof data.outdated !== 'boolean')
    || typeof data.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(data.fingerprint)
    || !Array.isArray(data.versions) || !data.versions.every(validVersion)
    || new Set(data.versions.map(v => v.id)).size !== data.versions.length) {
    throw new Error('Unsupported or damaged screenshot details');
  }
  // A client that doesn't know the sensitive flag may have cleared only needsReview.
  for (const version of data.versions) if (version.sensitive) version.needsReview = true;
  return data;
}

/** Explicit author actions only. No editable Original, OCR text or hidden pixels enter a version. */
export class ScreenshotDetailsStore {
  private queue = Promise.resolve();

  constructor(private readonly storage: Storage, private readonly settings: () => StoreSettings) {}

  private folder(path: string): string {
    const { originalsFolder: name, previousOriginalsFolders } = this.settings();
    if (!isScreenshotPath(path) || isInOriginalsFolder(path, name, previousOriginalsFolders)) throw new Error('Invalid screenshot');
    return versionsFolder(originalPaths(path, name));
  }

  async read(path: string): Promise<ScreenshotDetails> {
    const file = this.folder(path) + '/details.json';
    return await this.storage.exists(file) ? parse(await this.storage.read(file)) : { format: 1, versions: [] };
  }

  ownsFolder(folder: string): Promise<boolean> {
    return ownsVersionsFolder(this.storage, folder);
  }

  private async ensureFolder(folder: string): Promise<void> {
    for (const dir of [parentPath(folder), folder]) {
      if (!await this.storage.exists(dir)) await this.storage.mkdir(dir);
    }
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private async write(path: string, data: ScreenshotDetails, fingerprint: string): Promise<void> {
    const folder = this.folder(path);
    if (!await this.storage.exists(path) || (await this.read(path)).revision !== data.revision) throw new DetailsChanged();
    await this.ensureFolder(folder);
    const next = { ...data, revision: crypto.randomUUID(), fingerprint };
    await this.storage.write(folder + '/details.json', JSON.stringify(next));
  }

  review(path: string, status: ReviewStatus, revision?: string): Promise<void> {
    return this.serial(async () => {
      const { reviewedOn, outdated } = status;
      if (reviewedOn && !validDate(reviewedOn)) throw new Error('Invalid review date');
      const data = await this.read(path);
      if (data.revision !== revision) throw new DetailsChanged();
      if (data.reviewedOn === reviewedOn && !!data.outdated === !!outdated) return;
      data.reviewedOn = reviewedOn || undefined;
      data.outdated = outdated || undefined;
      await this.write(path, data, await fingerprintOf(await this.storage.readScreenshot(path)));
    });
  }

  /** After removing the last editing record, pairing has only this Fingerprint to identify an outside rename. */
  trackUnedited(path: string, bytes: ArrayBuffer): Promise<void> {
    return this.serial(async () => {
      const data = await this.read(path);
      if (!data.revision) return;
      const fingerprint = await fingerprintOf(bytes);
      if (fingerprint !== data.fingerprint) await this.write(path, data, fingerprint);
    });
  }

  /** Private paths derive solely from locally generated IDs. */
  capture(path: string, label: string, revision?: string): Promise<void> {
    return this.serial(async () => {
      const name = label.trim();
      const data = await this.read(path);
      if (data.revision !== revision) throw new DetailsChanged();
      if (!validName(name) || data.versions.some(v => v.name.toLowerCase() === name.toLowerCase())) {
        throw new VersionNameTaken();
      }
      const bytes = await this.storage.readScreenshot(path);
      const fingerprint = await fingerprintOf(bytes);
      const id = crypto.randomUUID().replaceAll('-', '');
      const folder = this.folder(path);
      await this.ensureFolder(folder);
      const file = `${folder}/${id}.bin`;
      if (await this.storage.exists(file)) throw new DetailsChanged();
      await this.storage.writeBinary(file, bytes);
      try {
        data.versions.push({ id, name, fingerprint, needsReview: false });
        await this.write(path, data, fingerprint);
      } catch (error) {
        await this.storage.remove(file);
        throw error;
      }
    });
  }

  /** Fail closed on a later Redaction. Never apply the new coordinates to earlier captures. */
  flagEarlier(path: string): Promise<number> {
    return this.serial(async () => {
      const data = await this.read(path);
      // Even if already flagged, invalidate approvals from previews opened before this Redaction.
      if (data.versions.length) {
        for (const version of data.versions) version.needsReview = true;
        await this.write(path, data, data.fingerprint!);
      }
      return data.versions.length;
    });
  }

  async version(path: string, id: string, purpose: 'preview' | 'reuse' = 'reuse'): Promise<ArrayBuffer> {
    const data = await this.read(path);
    const version = data.versions.find(v => v.id === id);
    if (!version) throw new DetailsChanged();
    if (version.needsReview && purpose !== 'preview') throw new VersionNeedsReview();
    const bytes = await this.storage.readBinary(`${this.folder(path)}/${version.id}.bin`);
    if (await fingerprintOf(bytes) !== version.fingerprint || (await this.read(path)).revision !== data.revision) {
      throw new DetailsChanged();
    }
    return bytes;
  }

  checkVersion(path: string, id: string, revision: string, outcome: 'safe' | 'sensitive' = 'safe'): Promise<void> {
    return this.serial(async () => {
      const data = await this.read(path);
      const version = data.versions.find(v => v.id === id);
      if (data.revision !== revision || !version?.needsReview) throw new DetailsChanged();
      version.needsReview = outcome !== 'safe';
      if (version.needsReview) version.sensitive = true;
      else delete version.sensitive;
      await this.write(path, data, data.fingerprint!);
    });
  }
}

/** Never move or trash unrelated files just because their parent ends in .versions. */
export async function ownsVersionsFolder(storage: Storage, folder: string): Promise<boolean> {
  const record = folder + '/details.json';
  if (!await storage.exists(record)) return false;
  const data = parse(await storage.read(record));
  const expected = new Set([record, ...data.versions.map(v => `${folder}/${v.id}.bin`)]);
  const { files, folders } = await storage.list(folder);
  return !folders.length && files.every(file => expected.has(file));
}
