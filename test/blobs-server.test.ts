/**
 * BlobsKV against @netlify/blobs' own local server, not a hand-made fake
 * (review of main, AM.20): the real client's onlyIfNew and onlyIfMatch, its
 * etags, listing and deletes, and update() when two writers meet.
 *
 * Two things the local server (11.1) cannot show, found writing this: a list
 * with a prefix comes back empty (its signed URL gains a second "?", so the
 * prefix it reads is wrong), and its etag check is not atomic, so writes sent
 * at the same instant with one etag all succeed. Listing by prefix and truly
 * simultaneous writes are therefore tested on MemoryKV only, and are not
 * checked against real Netlify Blobs.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlobsKV, update } from '../netlify/functions/lib/store';

let server: BlobsServer;
let dir: string;
let kv: BlobsKV;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'acm-blobs-'));
  server = new BlobsServer({ directory: dir, token: 'local-test-token', logger: () => {} });
  const { port } = await server.start();
  kv = new BlobsKV(getStore({ name: 'autocomplete-mess', siteID: 'local-site', token: 'local-test-token', apiURL: `http://localhost:${port}` }));
});

afterAll(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('BlobsKV on the real Blobs client', () => {
  it('creates only once', async () => {
    expect(await kv.create('name/ada', { v: 1, player: 'a' })).toBe(true);
    expect(await kv.create('name/ada', { v: 1, player: 'b' })).toBe(false);
    expect((await kv.get('name/ada'))?.value).toEqual({ v: 1, player: 'a' });
  });

  it('replaces only while the etag is the one read', async () => {
    await kv.create('run/1', { n: 1 });
    const first = await kv.get('run/1');
    expect(first?.etag).toBeTruthy();
    expect(await kv.replace('run/1', { n: 2 }, first!.etag)).toBe(true);
    // The value changed since `first` was read: its etag no longer matches.
    expect(await kv.replace('run/1', { n: 3 }, first!.etag)).toBe(false);
    expect((await kv.get('run/1'))?.value).toEqual({ n: 2 });
  });

  it('answers null for a missing key, lists, and deletes', async () => {
    expect(await kv.get('nothing/here')).toBeNull();
    await kv.create('rate/2026122109/a', { n: 1 });
    await kv.create('rate/2026122109/b', { n: 1 });
    expect(await kv.keys('')).toEqual(expect.arrayContaining(['rate/2026122109/a', 'rate/2026122109/b']));
    await kv.delete('rate/2026122109/a');
    expect(await kv.keys('')).not.toContain('rate/2026122109/a');
    expect(await kv.get('rate/2026122109/a')).toBeNull();
  });

  it('update(): when two writers read the same version, the second is refused and tries again, so both count', async () => {
    await kv.create('rate/2026122110/count', { n: 0 });
    // The first two reads wait for each other, so both hold the same etag.
    let release: () => void = () => {};
    const bothRead = new Promise<void>((r) => (release = r));
    let reads = 0;
    let writes: Promise<unknown> = Promise.resolve();
    const meeting = {
      get: async (k: string) => {
        const hit = await kv.get(k);
        if (++reads === 2) release();
        if (reads <= 2) await bothRead;
        return hit;
      },
      create: (k: string, v: unknown) => kv.create(k, v),
      // One write at a time: the local server's etag check is not atomic (see above).
      replace: (k: string, v: unknown, e: string) => {
        const done = writes.then(() => kv.replace(k, v, e));
        writes = done;
        return done;
      },
      delete: (k: string) => kv.delete(k),
      keys: (p: string) => kv.keys(p),
    };
    const bump = (cur: unknown) => ({ n: ((cur as { n?: number } | null)?.n ?? 0) + 1 });
    // Both write once both have read: the real client refuses the stale etag, and update() reads again.
    const first = update(meeting, 'rate/2026122110/count', bump);
    const second = update(meeting, 'rate/2026122110/count', bump);
    await Promise.all([first, second]);
    expect(reads).toBeGreaterThanOrEqual(3);
    expect((await kv.get('rate/2026122110/count'))?.value).toEqual({ n: 2 });
  });
});
