// Language data on this device (ADR 0006): downloaded once from the Language data release of this plugin's repository
// (ADR 0009), checked against the SHA-256 pinned in languageFiles.ts and kept in IndexedDB, outside the vault, so it
// neither syncs nor lands in Git.
import { requestUrl } from 'obsidian';
import { fingerprintOf } from '../fingerprint';
import { languageDataRelease, languageFiles } from './languageFiles';
import { languageForHash } from './languages';

const database = 'editable-screenshots-language-data';
const store = 'files';
const releases = 'https://github.com/Venosta-web/editable-screenshots/releases/download';

export function languageFile(code: string) {
  const filename = code + '.traineddata.gz';
  return { filename, url: [releases, languageDataRelease, filename].join('/') };
}

export class LanguageDataError extends Error {
  constructor(readonly reason: 'unknown' | 'download' | 'mismatch', readonly code: string, options?: { cause?: unknown }) {
    super(`Language data for ${code}: ${reason}`, options);
  }
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened'));
  });
}

async function run<T>(mode: IDBTransactionMode, action: (files: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      // A successful put can still be rolled back, for example when the device runs out of storage.
      const transaction = db.transaction(store, mode);
      const request = action(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Language data transaction aborted'));
    });
  } finally {
    db.close();
  }
}

// Keyed by hash as well as code, so a release that pins newer data downloads it instead of reusing the old file.
const keyOf = (code: string, sha256: string) => `${code}:${sha256}`;

export class LanguageStore {
  /** One snapshot of the installed versions, without loading the language files themselves. */
  async installed(): Promise<Set<string>> {
    const keys = new Set(await run('readonly', (files) => files.getAllKeys()));
    return new Set(Object.entries(languageFiles)
      .filter(([code, file]) => keys.has(keyOf(code, file.sha256)))
      .map(([code]) => code));
  }

  async has(code: string): Promise<boolean> {
    const file = languageFiles[code];
    return Boolean(file && await run('readonly', (files) => files.count(keyOf(code, file.sha256))));
  }

  /** The Language data for a language, downloading it first if this device doesn't have it yet. */
  async get(code: string): Promise<Uint8Array> {
    const file = languageFiles[code];
    if (!file) throw new LanguageDataError('unknown', code);
    const stored = await run<unknown>('readonly', (files) => files.get(keyOf(code, file.sha256)));
    if (stored instanceof ArrayBuffer) return new Uint8Array(stored);
    let bytes: ArrayBuffer;
    try {
      bytes = (await requestUrl({ url: languageFile(code).url, throw: true })).arrayBuffer;
    } catch (error) {
      throw new LanguageDataError('download', code, { cause: error });
    }
    if (await fingerprintOf(bytes) !== file.sha256) throw new LanguageDataError('mismatch', code);
    await run('readwrite', (files) => files.put(bytes, keyOf(code, file.sha256)));
    return new Uint8Array(bytes);
  }

  /** Keeps a Language data file the user picked, for a device that can't download. Returns its language, or null. */
  async import(bytes: ArrayBuffer): Promise<string | null> {
    const sha256 = await fingerprintOf(bytes);
    const code = languageForHash(sha256);
    if (code) await run('readwrite', (files) => files.put(bytes, keyOf(code, sha256)));
    return code;
  }
}
