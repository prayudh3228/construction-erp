import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Where document bytes live (brief: "document storage behind an interface, local disk for dev,
 * S3-compatible later"). The database holds the key; keys are made here from a date and a random
 * id, never from what a user typed, so no file name can reach outside the store.
 */
export interface DocumentStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Best effort: used to tidy up after a failed save. */
  remove(key: string): Promise<void>;
}

export const DOCUMENT_STORAGE = Symbol('DOCUMENT_STORAGE');

const KEY = /^\d{4}\/\d{2}\/[0-9a-f-]{36}$/;

/** A new storage key: 2026/12/<uuid>. */
export function newStorageKey(now: Date): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}/${m}/${randomUUID()}`;
}

/** Files under one folder on local disk. */
export class LocalDiskStorage implements DocumentStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = isAbsolute(root) ? root : resolve(process.cwd(), root);
  }

  private pathOf(key: string): string {
    if (!KEY.test(key)) throw new Error('Invalid storage key');
    const full = resolve(this.root, ...key.split('/'));
    if (!full.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    // "wx": never overwrite; keys are unique.
    await writeFile(path, data, { flag: 'wx', mode: 0o640 });
  }

  get(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }
}

/** In memory, for tests. */
export class MemoryStorage implements DocumentStorage {
  readonly files = new Map<string, Buffer>();

  put(key: string, data: Buffer): Promise<void> {
    if (this.files.has(key)) return Promise.reject(new Error('Key exists'));
    this.files.set(key, Buffer.from(data));
    return Promise.resolve();
  }

  get(key: string): Promise<Buffer> {
    const data = this.files.get(key);
    return data ? Promise.resolve(data) : Promise.reject(new Error('Missing file'));
  }

  remove(key: string): Promise<void> {
    this.files.delete(key);
    return Promise.resolve();
  }
}
