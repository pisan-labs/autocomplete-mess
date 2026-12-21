import { describe, expect, it } from 'vitest';
import { BlobsKV, MemoryKV, StoreBusy, update, type BlobsLike, type KV } from '../netlify/functions/lib/store';

describe('MemoryKV', () => {
  it('creates only when absent and replaces only at the same version', async () => {
    const kv = new MemoryKV();
    expect(await kv.create('k', { n: 1 })).toBe(true);
    expect(await kv.create('k', { n: 2 })).toBe(false);
    const hit = await kv.get('k');
    expect(hit?.value).toEqual({ n: 1 });
    expect(await kv.replace('k', { n: 3 }, hit!.etag)).toBe(true);
    expect(await kv.replace('k', { n: 4 }, hit!.etag)).toBe(false);
    expect(await kv.replace('absent', { n: 5 }, hit!.etag)).toBe(false);
    expect((await kv.get('k'))?.value).toEqual({ n: 3 });
  });

  it('hands out copies, lists by prefix, and deletes', async () => {
    const kv = new MemoryKV();
    const value = { list: [1] };
    await kv.create('a/1', value);
    await kv.create('b/1', {});
    value.list.push(2);
    expect((await kv.get('a/1'))?.value).toEqual({ list: [1] });
    expect(await kv.keys('a/')).toEqual(['a/1']);
    await kv.delete('a/1');
    expect(await kv.get('a/1')).toBeNull();
    expect(kv.size).toBe(1);
  });
});

describe('update', () => {
  it('creates, then changes, and reports whether it wrote', async () => {
    const kv = new MemoryKV();
    expect(await update(kv, 'n', () => 1)).toEqual({ written: true, value: 1 });
    expect(await update(kv, 'n', (c) => (c as number) + 1)).toEqual({ written: true, value: 2 });
    expect(await update(kv, 'n', () => undefined)).toEqual({ written: false, value: 2 });
  });

  it('re-reads and retries when another writer got in first, keeping both changes', async () => {
    const kv = new MemoryKV();
    await kv.create('n', 0);
    let interfered = false;
    const racy: KV = {
      ...kv,
      get: (k) => kv.get(k),
      create: (k, v) => kv.create(k, v),
      delete: (k) => kv.delete(k),
      keys: (p) => kv.keys(p),
      async replace(k, v, etag) {
        if (!interfered) {
          interfered = true;
          const hit = await kv.get(k);
          await kv.replace(k, (hit!.value as number) + 10, hit!.etag);
        }
        return kv.replace(k, v, etag);
      },
    };
    expect(await update(racy, 'n', (c) => (c as number) + 1)).toEqual({ written: true, value: 11 });
    expect((await kv.get('n'))?.value).toBe(11);
  });

  it('gives up with StoreBusy after repeated clashes', async () => {
    const kv = new MemoryKV();
    const stuck: KV = { ...kv, get: async () => ({ value: 0, etag: 'x' }), replace: async () => false, create: async () => false, delete: async () => {}, keys: async () => [] };
    await expect(update(stuck, 'n', () => 1, 3)).rejects.toBeInstanceOf(StoreBusy);
  });
});

describe('BlobsKV', () => {
  function fakeBlobs() {
    const calls: unknown[][] = [];
    const blobs: BlobsLike = {
      async getWithMetadata(key) {
        calls.push(['get', key]);
        if (key === 'none') return null;
        if (key === 'noetag') return { data: { a: 1 } };
        return { data: { a: 1 }, etag: '"e1"' };
      },
      async setJSON(key, value, options) {
        calls.push(['set', key, value, options]);
        return { modified: key !== 'clash' };
      },
      async delete(key) {
        calls.push(['delete', key]);
      },
      async *list({ prefix }) {
        yield { blobs: [{ key: `${prefix}1` }, { key: `${prefix}2` }] };
        yield { blobs: [{ key: `${prefix}3` }] };
      },
    };
    return { blobs, calls };
  }

  it('reads values with their etag', async () => {
    const { blobs } = fakeBlobs();
    const kv = new BlobsKV(blobs);
    expect(await kv.get('k')).toEqual({ value: { a: 1 }, etag: '"e1"' });
    expect(await kv.get('none')).toBeNull();
    expect(await kv.get('noetag')).toEqual({ value: { a: 1 }, etag: '' });
  });

  it('writes with the matching Blobs conditions', async () => {
    const { blobs, calls } = fakeBlobs();
    const kv = new BlobsKV(blobs);
    expect(await kv.create('k', 1)).toBe(true);
    expect(await kv.replace('k', 2, '"e1"')).toBe(true);
    expect(await kv.replace('clash', 2, '"e1"')).toBe(false);
    expect(calls).toContainEqual(['set', 'k', 1, { onlyIfNew: true }]);
    expect(calls).toContainEqual(['set', 'k', 2, { onlyIfMatch: '"e1"' }]);
  });

  it('refuses a replace without an etag instead of writing blind', async () => {
    const { blobs, calls } = fakeBlobs();
    expect(await new BlobsKV(blobs).replace('k', 2, '')).toBe(false);
    expect(calls).toEqual([]);
  });

  it('lists every page and deletes', async () => {
    const { blobs, calls } = fakeBlobs();
    const kv = new BlobsKV(blobs);
    expect(await kv.keys('run/')).toEqual(['run/1', 'run/2', 'run/3']);
    await kv.delete('k');
    expect(calls).toContainEqual(['delete', 'k']);
  });
});
