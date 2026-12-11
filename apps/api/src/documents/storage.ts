import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';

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

/** S3-compatible private bucket storage using the AWS Signature V4 REST protocol. */
export class S3Storage implements DocumentStorage {
  constructor(
    private readonly endpoint: string,
    private readonly bucket: string,
    private readonly region: string,
    private readonly accessKey: string,
    private readonly secretKey: string,
  ) {}

  private async request(method: 'PUT' | 'GET' | 'DELETE', key: string, data?: Buffer) {
    if (!KEY.test(key)) throw new Error('Invalid storage key');
    const base = new URL(this.endpoint);
    const path = `${base.pathname.replace(/\/$/, '')}/${awsEncode(this.bucket)}/${key.split('/').map(awsEncode).join('/')}`;
    const url = new URL(path, base.origin);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const date = amzDate.slice(0, 8);
    const bodyHash = createHash('sha256')
      .update(data ?? Buffer.alloc(0))
      .digest('hex');
    const headers = `host:${url.host}\nx-amz-content-sha256:${bodyHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonical = `${method}\n${url.pathname}\n\n${headers}\n${signedHeaders}\n${bodyHash}`;
    const scope = `${date}/${this.region}/s3/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${createHash('sha256').update(canonical).digest('hex')}`;
    const signature = createHmac('sha256', signingKey(this.secretKey, date, this.region))
      .update(stringToSign)
      .digest('hex');
    const authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    return fetch(url, {
      method,
      headers: {
        'x-amz-date': amzDate,
        'x-amz-content-sha256': bodyHash,
        authorization,
      },
      ...(data
        ? {
            body: data.buffer.slice(
              data.byteOffset,
              data.byteOffset + data.byteLength,
            ) as ArrayBuffer,
          }
        : {}),
      signal: AbortSignal.timeout(30_000),
    });
  }

  async put(key: string, data: Buffer): Promise<void> {
    const response = await this.request('PUT', key, data);
    if (!response.ok) throw new Error(`S3 put failed (${response.status})`);
  }

  async get(key: string): Promise<Buffer> {
    const response = await this.request('GET', key);
    if (!response.ok) throw new Error(`S3 get failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    const response = await this.request('DELETE', key);
    if (!response.ok && response.status !== 404)
      throw new Error(`S3 delete failed (${response.status})`);
  }
}

function awsEncode(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function signingKey(secret: string, date: string, region: string) {
  const hmac = (key: Buffer | string, value: string) =>
    createHmac('sha256', key).update(value).digest();
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), 's3'), 'aws4_request');
}
