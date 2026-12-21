import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../netlify/functions/lib/ids';
import { addressPart, addressWithin, hourOf, OTHER_PER_ADDRESS_HOUR, playerWithin, STARTS_PER_HOUR } from '../netlify/functions/lib/limits';
import { MemoryKV, update, type KV } from '../netlify/functions/lib/store';

const deps = (kv: KV, log: string[] = []) => ({
  kv,
  now: () => new Date('2026-12-21T09:15:00Z'),
  rng: () => 0,
  randomId: () => 'salt-of-the-hour',
  sha256Hex,
  log: (m: string) => log.push(m),
});

describe('addressPart', () => {
  it('keeps an IPv4 address whole, also when IPv6 wraps it', () => {
    expect(addressPart('203.0.113.9')).toBe('203.0.113.9');
    expect(addressPart('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it('keeps an IPv6 address’s first 64 bits, however it is written', () => {
    const net = '2001:db8:1:2::/64';
    expect(addressPart('2001:db8:1:2::a')).toBe(net);
    expect(addressPart('2001:0db8:0001:0002:ffff:0000:0000:0001')).toBe(net);
    expect(addressPart('2001:DB8:1:2:3:4:5:6')).toBe(net);
    expect(addressPart('2001:db8:1:2::a%eth0')).toBe(net);
    expect(addressPart('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressPart('::1')).toBe('0:0:0:0::/64');
    expect(addressPart('2001:db8:1:3::a')).not.toBe(net);
  });

  it('passes anything else through', () => {
    expect(addressPart('localhost')).toBe('localhost');
  });
});

describe('limits', () => {
  it('counts in the hour, UTC', () => {
    expect(hourOf(new Date('2026-12-21T09:59:59Z'))).toBe('2026122109');
  });

  it(`stops a player at ${STARTS_PER_HOUR} an hour`, async () => {
    const kv = new MemoryKV();
    await kv.create('rate/2026122109/start-player/abcdef0123456789', { n: STARTS_PER_HOUR - 1 });
    expect(await playerWithin('abcdef0123456789ffff', deps(kv))).toBe(true);
    expect(await playerWithin('abcdef0123456789ffff', deps(kv))).toBe(false);
  });

  it('makes one random value per hour, and keeps it for every request in that hour', async () => {
    const kv = new MemoryKV();
    await addressWithin('start', '203.0.113.9', deps(kv));
    await addressWithin('start', '203.0.113.9', { ...deps(kv), randomId: () => 'another' });
    expect(await kv.get('salt/2026122109')).toMatchObject({ value: { v: 1, salt: 'salt-of-the-hour' } });
    expect(await kv.keys('rate/')).toHaveLength(1);
  });

  it('lets a request through when its counter stays busy, and logs it', async () => {
    const kv = new MemoryKV();
    const log: string[] = [];
    const busy: KV = { ...kv, get: (k) => kv.get(k), create: async (k, v) => (k.startsWith('rate/') ? false : kv.create(k, v)), replace: async () => false, delete: (k) => kv.delete(k), keys: (p) => kv.keys(p) };
    expect(await playerWithin('p'.repeat(64), deps(busy, log))).toBe(true);
    expect(log[0]).toBe('limit: a player counter stayed busy; let through');
    expect(log.join()).not.toMatch(/rate\//);
  });

  it('passes other store failures on', async () => {
    const kv = new MemoryKV();
    const broken: KV = { ...kv, get: async () => Promise.reject(new Error('down')), create: async () => true, replace: async () => true, delete: async () => {}, keys: async () => [] };
    await expect(playerWithin('p'.repeat(64), deps(broken))).rejects.toThrow('down');
  });

  it('counts nothing when the address is unknown', async () => {
    const kv = new MemoryKV();
    expect(await addressWithin('other', undefined, deps(kv))).toBe(true);
    expect(kv.size).toBe(0);
  });
});

describe('update', () => {
  it('waits a little longer after each clash before trying again', async () => {
    const kv = new MemoryKV();
    let clashes = 2;
    const flaky: KV = { ...kv, get: (k) => kv.get(k), create: async (k, v) => (clashes-- > 0 ? false : kv.create(k, v)), replace: (k, v, e) => kv.replace(k, v, e), delete: (k) => kv.delete(k), keys: (p) => kv.keys(p) };
    const waits: number[] = [];
    const r = await update(flaky, 'n', () => 1, 6, async (attempt) => void waits.push(attempt));
    expect(r.written).toBe(true);
    expect(waits).toEqual([0, 1]);
  });
});

describe('a parallel flood from one address (AM.26)', () => {
  it.each([10, 50, 200])('sent %i at a time, passes no more than a fifth over the limit', async (wave) => {
    const kv = new MemoryKV();
    // Every read waits a turn, so the requests of a wave meet on their counters.
    const slow: KV = {
      get: async (k) => {
        await new Promise((r) => setTimeout(r, 0));
        return kv.get(k);
      },
      create: (k, v) => kv.create(k, v),
      replace: (k, v, e) => kv.replace(k, v, e),
      delete: (k) => kv.delete(k),
      keys: (p) => kv.keys(p),
    };
    const d = { ...deps(slow), rng: Math.random, log: () => {} };
    let passed = 0;
    for (let round = 0; round < 1_000; round++) {
      const answers = await Promise.all(Array.from({ length: wave }, () => addressWithin('other', '203.0.113.9', d)));
      const through = answers.filter(Boolean).length;
      passed += through;
      if (through === 0) break;
    }
    expect(passed).toBeGreaterThanOrEqual(OTHER_PER_ADDRESS_HOUR * 0.9);
    expect(passed).toBeLessThanOrEqual(OTHER_PER_ADDRESS_HOUR * 1.2);
  });
});
