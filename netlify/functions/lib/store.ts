/**
 * Where the game keeps its state: a key-value store with conditional writes.
 * Netlify Blobs in production (BlobsKV); memory in tests and local dev
 * (MemoryKV). Nothing else in the app knows which one it has.
 *
 * Conditional writes matter here: two players finishing at the same moment
 * both rewrite the leaderboard, and two taps on "Guess" both rewrite a run.
 * `replace` succeeds only when the value is still the one that was read, so
 * the loser re-reads and tries again instead of overwriting the winner.
 */

export interface Versioned {
  value: unknown;
  etag: string;
}

export interface KV {
  /** The value and its version, or null when the key is absent. */
  get(key: string): Promise<Versioned | null>;
  /** Writes only if the key is absent. False when it already exists. */
  create(key: string, value: unknown): Promise<boolean>;
  /** Writes only if the key still has this etag. False when it changed. */
  replace(key: string, value: unknown, etag: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Every key that starts with the prefix, in any order. */
  keys(prefix: string): Promise<string[]>;
}

export class MemoryKV implements KV {
  private readonly data = new Map<string, { json: string; etag: string }>();
  private version = 0;

  async get(key: string): Promise<Versioned | null> {
    const hit = this.data.get(key);
    return hit ? { value: JSON.parse(hit.json) as unknown, etag: hit.etag } : null;
  }

  async create(key: string, value: unknown): Promise<boolean> {
    if (this.data.has(key)) return false;
    this.write(key, value);
    return true;
  }

  async replace(key: string, value: unknown, etag: string): Promise<boolean> {
    const hit = this.data.get(key);
    if (!hit || hit.etag !== etag) return false;
    this.write(key, value);
    return true;
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async keys(prefix: string): Promise<string[]> {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }

  /** For tests: how many keys are stored. */
  get size(): number {
    return this.data.size;
  }

  private write(key: string, value: unknown): void {
    this.version += 1;
    // Stored as JSON, as Blobs does, so a caller can never mutate what is stored.
    this.data.set(key, { json: JSON.stringify(value), etag: `"m${this.version}"` });
  }
}

/** The part of a Netlify Blobs store this app uses (see @netlify/blobs Store). */
export interface BlobsLike {
  getWithMetadata(key: string, options: { type: 'json' }): Promise<{ data: unknown; etag?: string } | null>;
  setJSON(key: string, value: unknown, options?: { onlyIfNew?: boolean; onlyIfMatch?: string }): Promise<{ modified: boolean }>;
  delete(key: string): Promise<unknown>;
  list(options: { prefix: string; paginate: true }): AsyncIterable<{ blobs: { key: string }[] }>;
}

export class BlobsKV implements KV {
  constructor(private readonly blobs: BlobsLike) {}

  async get(key: string): Promise<Versioned | null> {
    const hit = await this.blobs.getWithMetadata(key, { type: 'json' });
    if (!hit) return null;
    // Blobs always returns an etag for a stored entry; '' would never match a
    // later replace, so a missing one fails safe (the write is retried, then refused).
    return { value: hit.data, etag: hit.etag ?? '' };
  }

  async create(key: string, value: unknown): Promise<boolean> {
    return (await this.blobs.setJSON(key, value, { onlyIfNew: true })).modified;
  }

  async replace(key: string, value: unknown, etag: string): Promise<boolean> {
    if (!etag) return false;
    return (await this.blobs.setJSON(key, value, { onlyIfMatch: etag })).modified;
  }

  async delete(key: string): Promise<void> {
    await this.blobs.delete(key);
  }

  /** Blobs lists up to 1,000 keys a request; paginate reads every page. */
  async keys(prefix: string): Promise<string[]> {
    const out: string[] = [];
    for await (const page of this.blobs.list({ prefix, paginate: true })) {
      for (const b of page.blobs) out.push(b.key);
    }
    return out;
  }
}

/** Waits before the next try after a clash; `attempt` counts from 0. */
export type Pause = (attempt: number) => Promise<void>;

/**
 * A short random wait that doubles with each clash (up to 5, 10, 20... ms),
 * so writers that met once spread out instead of meeting again at once.
 */
export const jitter: Pause = (attempt) => new Promise((resolve) => setTimeout(resolve, Math.random() * 5 * 2 ** attempt));

/**
 * Read, change, write back only if nobody wrote in between; on a clash,
 * wait a little (`pause`), read again and retry. `change` gets the current
 * value (null when absent) and returns the new one, or `undefined` to leave
 * the store as it is. Says whether it wrote, with the value now stored;
 * throws StoreBusy after `attempts` clashes in a row.
 */
export async function update<T>(
  kv: KV,
  key: string,
  change: (current: unknown) => T | undefined,
  attempts = 6,
  pause: Pause = jitter,
): Promise<{ written: true; value: T } | { written: false; value: unknown }> {
  for (let i = 0; i < attempts; i++) {
    const hit = await kv.get(key);
    const current = hit ? hit.value : null;
    const next = change(current);
    if (next === undefined) return { written: false, value: current };
    const ok = hit ? await kv.replace(key, next, hit.etag) : await kv.create(key, next);
    if (ok) return { written: true, value: next };
    if (i < attempts - 1) await pause(i);
  }
  throw new StoreBusy(key);
}

export class StoreBusy extends Error {
  override name = 'StoreBusy';
  constructor(key: string) {
    super(`too many concurrent writes to ${key}`);
  }
}
