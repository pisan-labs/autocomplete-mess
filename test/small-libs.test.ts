import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bearerToken, supabaseUser } from '../netlify/functions/lib/auth';
import { isBlockedName } from '../netlify/functions/lib/blocklist';
import { BATCH, BUDGET_MS, cleanup, KEEP_WEEKS, RETAIN_MONTHS, RETENTION_HOURS } from '../netlify/functions/lib/cleanup';
import { isToken, newRunId, randomId, runKey, sha256Hex } from '../netlify/functions/lib/ids';
import { forgetMany } from '../netlify/functions/lib/records';
import { MemoryKV, type KV } from '../netlify/functions/lib/store';
import { isMode, modeOf, MODES, splitMode, deckOfMode } from '../src/shared/api';
import { base64url } from '../src/shared/b64';
import { cleanName, nameKey, nameProblem } from '../src/shared/name';

describe('ids', () => {
  it('makes run ids with their UTC day and 128 random bits', () => {
    const id = newRunId(new Date('2026-12-21T23:59:00Z'));
    expect(id).toMatch(/^20261221-[A-Za-z0-9_-]{22}$/);
    expect(runKey(id)).toBe(`run/20261221/${id.slice(9)}`);
    expect(randomId()).not.toBe(randomId());
  });

  it('refuses anything that is not a run id', () => {
    for (const bad of [undefined, 42, '', '2026-12-21-x', '20261221-short', '20261221-../../../etc/passwd/xx']) expect(runKey(bad)).toBeNull();
  });

  it('knows a device token', () => {
    expect(isToken('a'.repeat(43))).toBe(true);
    expect(isToken('a'.repeat(42))).toBe(false);
    expect(isToken(`${'a'.repeat(42)}/`)).toBe(false);
    expect(isToken(null)).toBe(false);
  });

  it('hashes with sha256 and encodes base64url', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(base64url(new Uint8Array([251, 255, 191]))).toBe('-_-_');
  });
});

describe('modes', () => {
  it('are two decks by two ways to answer', () => {
    expect(MODES).toHaveLength(4);
    expect(modeOf('texts', 'pick')).toBe('texts-pick');
    expect(splitMode('sayings-type')).toEqual({ deck: 'sayings', style: 'type' });
    expect(deckOfMode('texts-type')).toBe('texts');
    expect(isMode('texts-pick')).toBe(true);
    expect(isMode('texts-drag')).toBe(false);
    expect(isMode(3)).toBe(false);
  });
});

describe('names', () => {
  it('tidies spaces and Unicode forms', () => {
    expect(cleanName('  Ada   Lovelace ')).toBe('Ada Lovelace');
  });

  it('says in plain words what is wrong', () => {
    expect(nameProblem('A')).toMatch(/at least 2 characters/);
    expect(nameProblem('x'.repeat(21))).toMatch(/at most 20/);
    expect(nameProblem('Ada<script>')).toMatch(/letters, numbers/);
    expect(nameProblem('-.')).toMatch(/at least 2 letters or numbers/);
    expect(nameProblem('Zoë 2')).toBeNull();
    expect(nameProblem("O'Neil-Smith")).toBeNull();
  });

  // Review of main, AM.6.
  it('refuses a name that shows as blank', () => {
    for (const blank of ['\u3164\u3164', 'Ada\u200B', '\u115F\u1160ab', 'a\uFFA0b', 'Ada\u2060Lovelace']) expect(nameProblem(blank), JSON.stringify(blank)).toMatch(/can be seen/);
  });

  it('refuses Latin, Cyrillic and Greek letters mixed in one name, which pass for one another', () => {
    expect(nameProblem('\u0410dmin')).toMatch(/one alphabet/); // Cyrillic А
    expect(nameProblem('H\u0456ntW\u0456se')).toMatch(/one alphabet/); // Cyrillic і
    expect(nameProblem('\u0391da')).toMatch(/one alphabet/); // Greek Α
    expect(nameProblem('Мария')).toBeNull();
    expect(nameProblem('Σοφία')).toBeNull();
    expect(nameProblem('さくら 桜')).toBeNull();
  });

  it('takes names whose vowel signs are marks, and no stray marks', () => {
    expect(nameProblem('नमस्ते')).toBeNull();
    expect(nameProblem('สวัสดี')).toBeNull();
    expect(nameKey('नमस्ते')).not.toBe(nameKey('नमस्त'));
    expect(nameProblem('A\u0332da')).toMatch(/letters, numbers/); // a mark under a Latin letter
    expect(nameProblem('\u0301ab')).toMatch(/letters, numbers/); // a mark with no letter
    expect(nameProblem('क\u093e\u093e\u093e')).toMatch(/letters, numbers/); // three in a row
  });

  it('counts names the same when only case, spaces or punctuation differ', () => {
    expect(nameKey('Ada L')).toBe(nameKey('ada-l'));
    expect(nameKey('Ada L')).not.toBe(nameKey('Ada M'));
  });
});

describe('the word filter', () => {
  it('blocks slurs and swearing, also with digits for letters or letters repeated', () => {
    for (const bad of ['fuck', 'FuuuCK you', 'sh1t head', 'b!tch', 'n1gger', 'a$$hole', 'Hitler fan', 'Admin', 'HintWise', 'dick', 'big ass'])
      expect(isBlockedName(bad), bad).toBe(true);
  });

  it('lets through innocent names that contain a blocked word', () => {
    for (const ok of ['Analyst', 'Canal Boat', 'Torpedo', 'Fukuoka', 'Swank', 'Dickens', 'Hancock', 'Peacock', 'Spicy', 'Cassie', 'Classic', 'Therapist', 'Ada'])
      expect(isBlockedName(ok), ok).toBe(false);
  });

  it('blocks names that pass for the people running the game, inside longer names too (AM.6)', () => {
    for (const bad of ['HintWiseOfficial', 'TheAdmin', 'Admin1', 'Adm1n', 'SiteOwner', 'Mod1', 'M0d', 'Team Staff', 'Unofficial', 'HintWiseFan', 'Аԁміn'])
      expect(isBlockedName(bad), bad).toBe(true);
  });

  it('still lets through innocent names with those letters inside', () => {
    for (const ok of ['Badminton', 'Modest', 'Model T', 'Downer', 'Supporter', 'Commodore', 'Staffie', 'Ownership'])
      expect(isBlockedName(ok), ok).toBe(false);
  });
});

describe('the sign-in check', () => {
  it('reads a bearer token', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken('Bearer short')).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  const user = 'a1b2c3d4-e5f6-4789-a012-b3c4d5e6f789';
  const answer = (status: number, body?: unknown) => async () => new Response(body === undefined ? 'oops' : JSON.stringify(body), { status });

  it('asks Supabase Auth with the anon key and the session', async () => {
    let seen: { url: string; headers: Record<string, string> } | null = null;
    const verify = supabaseUser({
      url: 'https://auth.example/',
      anonKey: 'anon',
      fetch: async (url, init) => {
        seen = { url: String(url), headers: init?.headers as Record<string, string> };
        return new Response(JSON.stringify({ id: user }), { status: 200 });
      },
    });
    expect(await verify('tok')).toEqual({ kind: 'user', id: user });
    expect(seen).toEqual({ url: 'https://auth.example/auth/v1/user', headers: { apikey: 'anon', authorization: 'Bearer tok' } });
  });

  it('treats a refused session as signed out, and anything else as unavailable, never a yes', async () => {
    expect(await supabaseUser({ fetch: answer(401, {}) })('t')).toEqual({ kind: 'signed-out' });
    expect(await supabaseUser({ fetch: answer(403, {}) })('t')).toEqual({ kind: 'signed-out' });
    expect((await supabaseUser({ fetch: answer(500, {}) })('t')).kind).toBe('unavailable');
    expect((await supabaseUser({ fetch: answer(200) })('t')).kind).toBe('unavailable');
    expect((await supabaseUser({ fetch: answer(200, { id: 'not-a-uuid' }) })('t')).kind).toBe('unavailable');
    expect((await supabaseUser({ fetch: answer(200, null) })('t')).kind).toBe('unavailable');
    const down = supabaseUser({ fetch: async () => Promise.reject(new TypeError('network')) });
    expect(await down('t')).toEqual({ kind: 'unavailable', why: 'TypeError' });
  });
});

describe('cleanup', () => {
  it('removes past hourly counters and values, old weekly boards and old runs, and keeps the rest', async () => {
    const kv = new MemoryKV();
    const keep = [
      'run/20261220/a',
      'run/20261221/b',
      'rate/2026122112/start-player/x',
      'salt/2026122112',
      'board/sayings-type/all',
      'board/sayings-type/week/2026-W52',
      'board/sayings-type/week/2026-W50',
      'name/ada',
      'player/p',
      'seen/p/sayings-type',
    ];
    const drop = ['run/20261219/c', 'rate/2026122111/start-address/y', 'salt/2026122111', 'board/texts-pick/week/2026-W49'];
    for (const k of [...keep, ...drop]) await kv.create(k, {});
    const done = await cleanup(kv, new Date('2026-12-21T12:30:00Z'));
    expect(done).toEqual({ rates: 2, weeks: 1, runs: 1, notes: 0, players: 0, seen: 0, failed: 0, left: 0, unlisted: [] });
    expect((await kv.keys('')).sort()).toEqual([...keep].sort());
    expect(KEEP_WEEKS).toBe(2);
  });

  // Review of main, AM.8: a counter made at 00:05 was kept until the next midnight.
  it.each(['00:05', '13:59', '23:01'])('run at the hour after %s, removes that hour’s counters', async (at) => {
    const kv = new MemoryKV();
    const written = new Date(`2026-12-21T${at}:00Z`);
    const hour = written.toISOString().slice(0, 13).replace(/[-T]/g, '');
    await kv.create(`rate/${hour}/start-address/abc`, { n: 1 });
    await kv.create(`salt/${hour}`, { v: 1, salt: 's' });
    await cleanup(kv, new Date(written.getTime() + 3_600_000 - (written.getUTCMinutes() * 60_000)));
    expect(await kv.keys('rate/')).toEqual([]);
    expect(await kv.keys('salt/')).toEqual([]);
  });

  it('deletes the hour’s random value before its counters, so the value is never what is left (AM.29)', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 300; i++) await kv.create(`rate/2026122100/start-address/w/${i}`, {});
    await kv.create('salt/2026122100', { v: 1, salt: 's' });
    let deleted = 0;
    const counting: KV = { get: (k) => kv.get(k), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), keys: (p) => kv.keys(p), delete: async (k) => void (deleted++, await kv.delete(k)) };
    // Time runs out after the first batch.
    const done = await cleanup(counting, new Date('2026-12-21T01:00:00Z'), () => (deleted > 1 ? BUDGET_MS + 1 : 0));
    expect(await kv.get('salt/2026122100')).toBeNull();
    expect(done.left).toBeGreaterThan(0);
    // No listing starts after the budget, and the log can say which were not reached.
    expect(done.unlisted).toEqual(['board/', 'run/', 'moved/', 'deleted/']);
  });

  // Sign-in review, AM.39: the note that a browser's records moved to an account was kept for ever.
  it('removes a note of moved records on the runs’ day rule, and one it cannot read', async () => {
    const kv = new MemoryKV();
    await kv.create('moved/today', { v: 1, to: 'a', at: '2026-12-21T00:10:00.000Z' });
    await kv.create('moved/yesterday', { v: 1, to: 'a', at: '2026-12-20T23:59:00.000Z' });
    await kv.create('moved/before', { v: 1, to: 'a', at: '2026-12-19T23:59:00.000Z' });
    await kv.create('moved/undated', { v: 1, to: 'a' });
    await kv.create('moved/garbled', { v: 1, to: 'a', at: 'soon' });
    await kv.create('run/20261219/r', {});
    const done = await cleanup(kv, new Date('2026-12-21T12:00:00Z'));
    expect(done.notes).toBe(3);
    expect((await kv.keys('moved/')).sort()).toEqual(['moved/today', 'moved/yesterday']);
    // A game begun before a kept note is kept as well, and one older than a removed note is gone with it.
    expect(await kv.keys('run/')).toEqual([]);
  });

  // Sign-in review of the follow-ups, AM.49: every run began at the top, so old notes past the first few hundred were never read.
  it('starts reading notes at a random place, so notes past what one run can read are reached too', async () => {
    const kv = new MemoryKV();
    const ids = Array.from({ length: 60 }, (_, i) => `moved/d${String(i).padStart(2, '0')}`);
    for (const k of ids) await kv.create(k, { v: 1, to: 'a', at: '2026-12-01T00:00:00.000Z' });
    let reads = 0;
    const counting: KV = { get: async (k) => (reads++, kv.get(k)), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), keys: (p) => kv.keys(p), delete: (k) => kv.delete(k) };
    // Half way down the list: the first batch is d30 to d54.
    const done = await cleanup(counting, new Date('2026-12-21T12:00:00Z'), () => (reads >= BATCH ? BUDGET_MS + 1 : 0), () => 0.5);
    expect(done.notes).toBe(BATCH);
    const left = (await kv.keys('moved/')).sort();
    expect(left).toEqual([...ids.slice(0, 30), ...ids.slice(30 + BATCH)]);
    // Round to the start: from d50, the batch is d50 to d59 and d00 to d14.
    const kv2 = new MemoryKV();
    for (const k of ids) await kv2.create(k, { v: 1, to: 'a', at: '2026-12-01T00:00:00.000Z' });
    let reads2 = 0;
    const counting2: KV = { get: async (k) => (reads2++, kv2.get(k)), create: (k, v) => kv2.create(k, v), replace: (k, v, e) => kv2.replace(k, v, e), keys: (p) => kv2.keys(p), delete: (k) => kv2.delete(k) };
    await cleanup(counting2, new Date('2026-12-21T12:00:00Z'), () => (reads2 >= BATCH ? BUDGET_MS + 1 : 0), () => 50 / 60);
    expect((await kv2.keys('moved/')).sort()).toEqual(ids.slice(15, 50));
  });

  // Review of main, AM.13: the owner's 12 months (22 December 2026).
  describe('what has not been used for 12 months, each morning', () => {
    const DAY_RUN = new Date('2027-12-22T03:10:00Z');
    const old = '2026-12-21T03:00:00.000Z'; // a year and a day before the day's run
    const recent = '2027-11-01T00:00:00.000Z';

    async function stored(entries: Record<string, unknown>) {
      const kv = new MemoryKV();
      for (const [k, v] of Object.entries(entries)) await kv.create(k, v);
      return kv;
    }
    const player = (name: string | null, updatedAt: string) => ({ v: 1, name, best: { 'sayings-type': 3 }, createdAt: old, updatedAt });
    const board = (entries: { player: string; name: string }[]) => ({ v: 1, entries: entries.map((e) => ({ ...e, best: 3, at: old })) });

    it('removes a player unused for 12 months everywhere: record, name, board entries and records of sentences shown', async () => {
      const kv = await stored({
        'player/gone': player('Gone', old),
        'name/gone': { v: 1, player: 'gone' },
        'seen/gone/sayings-type': { v: 1, ids: ['s1'], at: old },
        'player/kept': player('Kept', recent),
        'name/kept': { v: 1, player: 'kept' },
        'board/sayings-type/all': board([{ player: 'gone', name: 'Gone' }, { player: 'kept', name: 'Kept' }]),
        'name/removed': { v: 1, removed: true },
      });
      const done = await cleanup(kv, DAY_RUN);
      expect(done.players).toBe(1);
      expect(await kv.get('player/gone')).toBeNull();
      expect(await kv.get('name/gone')).toBeNull();
      expect(await kv.get('seen/gone/sayings-type')).toBeNull();
      expect(((await kv.get('board/sayings-type/all'))?.value as { entries: { name: string }[] }).entries.map((e) => e.name)).toEqual(['Kept']);
      expect(await kv.get('player/kept')).not.toBeNull();
      expect(await kv.get('name/kept')).not.toBeNull();
      // A name the owner removed stays removed.
      expect(await kv.get('name/removed')).not.toBeNull();
    });

    it('keeps a player whose last score is old but who played since, or whose record has no time yet', async () => {
      const kv = await stored({
        'player/plays': player('Plays', old),
        'seen/plays/texts-pick': { v: 1, ids: ['t2'], at: recent },
        'player/undated': player('Undated', old),
        'seen/undated/sayings-type': { v: 1, ids: ['s1'] },
      });
      expect((await cleanup(kv, DAY_RUN)).players).toBe(0);
      expect(await kv.get('player/plays')).not.toBeNull();
      expect(await kv.get('player/undated')).not.toBeNull();
    });

    it('removes a record of sentences shown not written for 12 months, and dates one written before records carried a time', async () => {
      const kv = await stored({
        'seen/browser/sayings-type': { v: 1, ids: ['s1'], at: old },
        'seen/browser/texts-type': { v: 1, ids: ['t1'], at: recent },
        'seen/early/sayings-pick': { v: 1, ids: ['s4'] },
      });
      const done = await cleanup(kv, DAY_RUN);
      expect(done.seen).toBe(1);
      expect(await kv.get('seen/browser/sayings-type')).toBeNull();
      expect(await kv.get('seen/browser/texts-type')).not.toBeNull();
      expect((await kv.get('seen/early/sayings-pick'))?.value).toEqual({ v: 1, ids: ['s4'], at: DAY_RUN.toISOString() });
    });

    it('keeps everything just inside 12 months, and does nothing at the other hours', async () => {
      const inside = '2026-12-22T03:20:00.000Z';
      const kv = await stored({ 'player/near': player('Near', inside), 'seen/near/sayings-type': { v: 1, ids: ['s1'], at: inside } });
      expect(await cleanup(kv, DAY_RUN)).toMatchObject({ players: 0, seen: 0 });
      const later = await stored({ 'player/gone': player('Gone', old), 'seen/x/sayings-type': { v: 1, ids: ['s1'], at: old } });
      expect(await cleanup(later, new Date('2027-12-22T10:10:00Z'))).toMatchObject({ players: 0, seen: 0 });
      expect(await later.get('player/gone')).not.toBeNull();
      expect(RETAIN_MONTHS).toBe(12);
      expect(RETENTION_HOURS).toEqual([3, 4, 5, 6, 7, 8]);
    });

    it('reads players and records in batches, from a random place, inside the time budget', async () => {
      const entries: Record<string, unknown> = {};
      for (let i = 0; i < 60; i++) entries[`seen/p${String(i).padStart(2, '0')}/sayings-type`] = { v: 1, ids: ['s1'], at: old };
      const kv = await stored(entries);
      let reads = 0;
      const counting: KV = { get: async (k) => (reads++, kv.get(k)), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), keys: (p) => kv.keys(p), delete: (k) => kv.delete(k) };
      const done = await cleanup(counting, DAY_RUN, () => (reads >= BATCH ? BUDGET_MS + 1 : 0), () => 0.5);
      expect(done.seen).toBe(BATCH);
      expect(done.left).toBe(60 - BATCH);
      expect((await kv.keys('seen/')).sort()[0]).toBe('seen/p00/sayings-type');
    });
  });

  it('reads notes in batches and stops at the time budget too', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 60; i++) await kv.create(`moved/d${i}`, { v: 1, to: 'a', at: '2026-12-01T00:00:00.000Z' });
    let reads = 0;
    const counting: KV = { get: async (k) => (reads++, kv.get(k)), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), keys: (p) => kv.keys(p), delete: (k) => kv.delete(k) };
    const done = await cleanup(counting, new Date('2026-12-21T12:00:00Z'), () => (reads >= BATCH ? BUDGET_MS + 1 : 0));
    expect(reads).toBe(BATCH);
    expect(done.notes).toBe(BATCH);
    expect(done.left).toBe(60 - BATCH);
  });

  it('is scheduled every hour, which the page’s "within about an hour" depends on', () => {
    expect(readFileSync('netlify/functions/cleanup.mts', 'utf8')).toMatch(/schedule: '@hourly'/);
  });

  it(`deletes ${BATCH} at a time, counters first, and stops at the time budget, saying how many are left`, async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 3_000; i++) await kv.create(`run/20261201/r${i}`, {});
    for (let i = 0; i < 60; i++) await kv.create(`rate/2026122100/start-player/p${i}`, {});
    let inFlight = 0;
    let most = 0;
    const deleted: string[] = [];
    const watched: KV = {
      get: (k) => kv.get(k),
      create: (k, v) => kv.create(k, v),
      replace: (k, v, e) => kv.replace(k, v, e),
      keys: (p) => kv.keys(p),
      async delete(k) {
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 0));
        deleted.push(k);
        inFlight--;
        return kv.delete(k);
      },
    };
    // A fake clock: each batch "takes" a second.
    let batches = 0;
    const done = await cleanup(watched, new Date('2026-12-21T12:00:00Z'), () => (batches = Math.ceil(deleted.length / BATCH)) * 1_000);
    expect(most).toBe(BATCH);
    // The counters went first.
    expect(deleted.slice(0, 60).every((k) => k.startsWith('rate/'))).toBe(true);
    expect(done.rates).toBe(60);
    expect(batches * 1_000).toBeGreaterThan(BUDGET_MS);
    expect(done.runs + done.left).toBe(3_000);
    expect(done.left).toBeGreaterThan(0);
    expect(await kv.keys('run/')).toHaveLength(done.left);
  });
});


describe('the 12-month runs, round 3 of the follow-ups review (AM.50, AM.53, AM.54, AM.57)', () => {
  const RUN = new Date('2027-12-22T03:10:00Z');
  const OLD = '2026-12-21T03:00:00.000Z';
  const RECENT = '2027-11-01T00:00:00.000Z';
  const player = (name: string | null, playedAt: string | undefined, updatedAt = playedAt ?? OLD) => ({
    v: 1,
    name,
    best: { 'sayings-type': 3 },
    createdAt: OLD,
    updatedAt,
    ...(playedAt ? { playedAt } : {}),
  });

  /** Players p00.. on the all-time board, each with a name and a record of sentences shown. */
  async function leavingStore(n: number, playedAt = OLD) {
    const kv = new MemoryKV();
    const entries = [];
    for (let i = 0; i < n; i++) {
      const id = `p${String(i).padStart(2, '0')}`;
      await kv.create(`player/${id}`, player(`Name ${id}`, playedAt));
      await kv.create(`name/name${id}`, { v: 1, player: id });
      await kv.create(`seen/${id}/sayings-type`, { v: 1, ids: ['s1'], at: playedAt });
      entries.push({ player: id, name: `Name ${id}`, best: 3, at: playedAt });
    }
    await kv.create('board/sayings-type/all', { v: 1, entries });
    return kv;
  }

  /** A store whose every call waits a few milliseconds, as a real one does. */
  function slow(kv: KV, writes: string[] = []): KV {
    const wait = () => new Promise((r) => setTimeout(r, 1 + Math.floor(Math.random() * 4)));
    return {
      get: async (k) => (await wait(), kv.get(k)),
      create: async (k, v) => (await wait(), writes.push(k), kv.create(k, v)),
      replace: async (k, v, e) => (await wait(), writes.push(k), kv.replace(k, v, e)),
      delete: async (k) => (await wait(), kv.delete(k)),
      keys: async (p) => (await wait(), kv.keys(p)),
    };
  }

  it('removes many players from one board in one run, with one write to that board a batch, on a store that takes time', async () => {
    const kv = await leavingStore(30);
    const writes: string[] = [];
    const done = await cleanup(slow(kv, writes), RUN, undefined, () => 0);
    expect(done).toMatchObject({ players: 30, failed: 0 });
    expect(writes.filter((k) => k === 'board/sayings-type/all')).toHaveLength(2); // two batches: 25 and 5
    expect(await kv.keys('player/')).toEqual([]);
    expect(await kv.keys('name/')).toEqual([]);
    expect(await kv.keys('seen/')).toEqual([]);
    expect(((await kv.get('board/sayings-type/all'))?.value as { entries: unknown[] }).entries).toEqual([]);
  });

  it('counts a batch that fails as left, and goes on to the records of sentences', async () => {
    const kv = await leavingStore(3);
    await kv.create('seen/browser/texts-type', { v: 1, ids: ['t1'], at: OLD });
    const failing: KV = { ...kv, get: (k) => kv.get(k), create: (k, v) => kv.create(k, v), keys: (p) => kv.keys(p), delete: (k) => kv.delete(k), replace: async (k, v, e) => (k.startsWith('board/') ? Promise.reject(new Error('busy')) : kv.replace(k, v, e)) };
    const done = await cleanup(failing, RUN);
    expect(done.failed).toBe(3);
    expect(done.left).toBeGreaterThanOrEqual(3);
    // Their names are still theirs: nothing was freed before the boards.
    expect(await kv.keys('name/')).toHaveLength(3);
    expect(await kv.get('seen/browser/texts-type')).toBeNull();
  });

  it('counts from the last game, not the last change: a merge alone keeps the old time', async () => {
    const kv = new MemoryKV();
    await kv.create('player/merged', player('Merged', OLD, RECENT));
    await kv.create('player/played', player('Played', RECENT));
    expect((await cleanup(kv, RUN)).players).toBe(1);
    expect(await kv.get('player/merged')).toBeNull();
    expect(await kv.get('player/played')).not.toBeNull();
  });

  it('keeps a player a day inside 12 months and removes one a day past them, by the record alone', async () => {
    const kv = new MemoryKV();
    await kv.create('player/eleven', player('Eleven', '2026-12-23T03:10:00.000Z'));
    await kv.create('player/twelve', player('Twelve', '2026-12-21T03:10:00.000Z'));
    expect((await cleanup(kv, RUN)).players).toBe(1);
    expect(await kv.get('player/eleven')).not.toBeNull();
    expect(await kv.get('player/twelve')).toBeNull();
  });

  it('dates a player record with no readable time, and keeps it', async () => {
    const kv = new MemoryKV();
    await kv.create('player/undated', { v: 1, name: 'Undated', best: {}, createdAt: 'x', updatedAt: 'not a time' });
    expect((await cleanup(kv, RUN)).players).toBe(0);
    expect((await kv.get('player/undated'))?.value).toMatchObject({ playedAt: RUN.toISOString() });
  });

  it('keeps a player whose record or record of sentences changed between the two reads', async () => {
    for (const changed of ['player/p00', 'seen/p00/sayings-type']) {
      const kv = await leavingStore(1);
      let reads = 0;
      const racing: KV = {
        ...kv,
        create: (k, v) => kv.create(k, v),
        replace: (k, v, e) => kv.replace(k, v, e),
        delete: (k) => kv.delete(k),
        keys: (p) => kv.keys(p),
        get: async (k) => {
          // A game writes between the decision and the second read.
          if (k === changed && ++reads === 2) {
            const cur = await kv.get(k);
            await kv.replace(k, { ...(cur!.value as object), at: RECENT, playedAt: RECENT }, cur!.etag);
          }
          return kv.get(k);
        },
      };
      expect((await cleanup(racing, RUN)).players, changed).toBe(0);
      expect(await kv.get('player/p00'), changed).not.toBeNull();
    }
  });

  it('keeps a record of sentences written between the two reads', async () => {
    const kv = new MemoryKV();
    await kv.create('seen/x/sayings-type', { v: 1, ids: ['s1'], at: OLD });
    let reads = 0;
    const racing: KV = {
      ...kv,
      create: (k, v) => kv.create(k, v),
      replace: (k, v, e) => kv.replace(k, v, e),
      delete: (k) => kv.delete(k),
      keys: (p) => kv.keys(p),
      get: async (k) => {
        if (k === 'seen/x/sayings-type' && ++reads === 2) {
          const cur = await kv.get(k);
          await kv.replace(k, { v: 1, ids: ['s1', 's2'], at: RECENT }, cur!.etag);
        }
        return kv.get(k);
      },
    };
    expect((await cleanup(racing, RUN)).seen).toBe(0);
    expect(await kv.get('seen/x/sayings-type')).not.toBeNull();
  });

  it('runs at six morning hours, the two kinds taking turns at going first, and names what time left unlisted', async () => {
    for (const [hour, first, second] of [
      ['03', 'player/', 'seen/'],
      ['04', 'seen/', 'player/'],
    ] as const) {
      const kv = await leavingStore(1);
      let listed = 0;
      const counting: KV = { ...kv, get: (k) => kv.get(k), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), delete: (k) => kv.delete(k), keys: (p) => (p === first ? listed++ : 0, kv.keys(p)) };
      // Time runs out once the first of the two has been listed.
      const done = await cleanup(counting, new Date(`2027-12-22T${hour}:10:00Z`), () => (listed > 0 ? BUDGET_MS + 1 : 0));
      expect(done.unlisted, hour).toEqual([second]);
    }
    const nothing = await cleanup(await leavingStore(1), new Date('2027-12-22T09:10:00Z'));
    expect(nothing).toMatchObject({ players: 0, seen: 0 });
    const allGone = await cleanup(new MemoryKV(), RUN, () => BUDGET_MS + 1);
    expect(allGone.unlisted).toEqual(['salt/', 'rate/', 'board/', 'run/', 'moved/', 'deleted/', 'board/*/all', 'player/', 'seen/']);
  });
});

describe('the follow-ups review, round 3, in the cleanup (AM.59, AM.62)', () => {
  const RUN = new Date('2027-12-22T03:10:00Z');

  it('dates a batch of records with no time all at once, so the first mornings after the release stay inside the time', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 60; i++) await kv.create(`seen/b${String(i).padStart(2, '0')}/sayings-type`, { v: 1, ids: ['s1'] });
    for (let i = 0; i < 30; i++) await kv.create(`player/u${String(i).padStart(2, '0')}`, { v: 1, name: null, best: {}, createdAt: 'x', updatedAt: 'x' });
    const inFlight = { seen: 0, player: 0 };
    const most = { seen: 0, player: 0 };
    const wait = () => new Promise((r) => setTimeout(r, 2));
    const slow: KV = {
      get: async (k) => (await wait(), kv.get(k)),
      create: async (k, v) => (await wait(), kv.create(k, v)),
      delete: async (k) => (await wait(), kv.delete(k)),
      keys: async (p) => (await wait(), kv.keys(p)),
      replace: async (k, v, e) => {
        const kind = k.startsWith('seen/') ? 'seen' : 'player';
        inFlight[kind]++;
        most[kind] = Math.max(most[kind], inFlight[kind]);
        await wait();
        inFlight[kind]--;
        return kv.replace(k, v, e);
      },
    };
    const done = await cleanup(slow, RUN);
    expect(done).toMatchObject({ players: 0, seen: 0, failed: 0, left: 0 });
    for (const k of await kv.keys('seen/')) expect((await kv.get(k))?.value, k).toMatchObject({ at: RUN.toISOString() });
    for (const k of await kv.keys('player/')) expect((await kv.get(k))?.value, k).toMatchObject({ playedAt: RUN.toISOString() });
    expect(most).toEqual({ seen: BATCH, player: BATCH });
  });

  it('removes records of sentences before the records, so a failure part-way leaves the record for the next run', async () => {
    const kv = new MemoryKV();
    const OLD = '2026-12-01T00:00:00.000Z';
    await kv.create('player/p', { v: 1, name: 'P', best: {}, createdAt: OLD, updatedAt: OLD, playedAt: OLD });
    await kv.create('name/p', { v: 1, player: 'p' });
    await kv.create('seen/p/sayings-type', { v: 1, ids: ['s1'], at: OLD });
    const failing: KV = { ...kv, get: (k) => kv.get(k), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), keys: (p) => kv.keys(p), delete: async (k) => (k.startsWith('seen/') ? Promise.reject(new Error('down')) : kv.delete(k)) };
    const done = await cleanup(failing, RUN);
    expect(done.failed).toBeGreaterThan(0);
    expect(await kv.get('player/p')).not.toBeNull();
    // No name is freed before the records of sentences are gone.
    expect(await kv.get('name/p')).not.toBeNull();
  });
});

describe('the follow-ups review, round 4, in the cleanup (AM.67)', () => {
  it('the morning runs free no name before the last board write', async () => {
    const kv = new MemoryKV();
    const OLD = '2026-12-01T00:00:00.000Z';
    for (const id of ['a', 'b']) {
      await kv.create(`player/${id}`, { v: 1, name: id.toUpperCase(), best: {}, createdAt: OLD, updatedAt: OLD, playedAt: OLD });
      await kv.create(`name/${id}`, { v: 1, player: id });
    }
    await kv.create('board/sayings-type/all', { v: 1, entries: [{ player: 'a', name: 'A', best: 1, at: OLD }, { player: 'b', name: 'B', best: 1, at: OLD }] });
    const ops: string[] = [];
    const watching: KV = { get: (k) => kv.get(k), keys: (p) => kv.keys(p), create: (k, v) => (ops.push(`write ${k}`), kv.create(k, v)), replace: (k, v, e) => (ops.push(`write ${k}`), kv.replace(k, v, e)), delete: (k) => (ops.push(`delete ${k}`), kv.delete(k)) };
    expect((await cleanup(watching, new Date('2027-12-22T03:10:00Z'))).players).toBe(2);
    const lastBoard = ops.map((o) => o.startsWith('write board/')).lastIndexOf(true);
    expect(ops.findIndex((o) => o.startsWith('delete name/'))).toBeGreaterThan(lastBoard);
  });
});

describe('the follow-ups review, round 5, in the cleanup (AM.69)', () => {
  const RUN = new Date('2027-12-22T03:10:00Z');
  const stranded = { player: 'x', name: 'Xa', best: 2, at: '2026-01-01T00:00:00.000Z' };

  it('removes a stranded entry even when the sweeps of players and records run out of time, at either hour', async () => {
    for (const hour of ['03', '04']) {
      const kv = new MemoryKV();
      await kv.create('board/sayings-type/all', { v: 1, entries: [stranded] });
      await kv.create('name/xa', { v: 1, player: 'x', at: '2026-01-01T00:00:00.000Z' });
      await kv.create('seen/x/sayings-type', { v: 1, ids: ['s1'], at: '2026-01-01T00:00:00.000Z' });
      let swept = false;
      const watching: KV = { ...kv, get: (k) => kv.get(k), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), delete: (k) => kv.delete(k), keys: (p) => ((swept ||= p === 'player/' || p === 'seen/'), kv.keys(p)) };
      // Time runs out the moment either 12-month sweep starts listing.
      const done = await cleanup(watching, new Date(`2027-12-22T${hour}:10:00Z`), () => (swept ? BUDGET_MS + 1 : 0));
      // One of the two found the time gone; the stranded entry went before either.
      expect(done.unlisted.filter((p) => p === 'player/' || p === 'seen/'), hour).toHaveLength(1);
      expect(done.unlisted, hour).not.toContain('board/*/all');
      expect(done.players, hour).toBe(1);
      expect(((await kv.get('board/sayings-type/all'))?.value as { entries: unknown[] }).entries, hour).toEqual([]);
      expect(await kv.get('name/xa'), hour).toBeNull();
      expect(await kv.get('seen/x/sayings-type'), hour).toBeNull();
    }
  });

  it('reads no record of sentences for an old entry whose id still has a record', async () => {
    const kv = new MemoryKV();
    await kv.create('board/sayings-type/all', { v: 1, entries: [{ ...stranded, player: 'y' }] });
    await kv.create('player/y', { v: 1, name: 'Xa', best: { 'sayings-type': 2 }, createdAt: 'x', updatedAt: 'x', playedAt: '2027-12-01T00:00:00.000Z' });
    const read: string[] = [];
    const counting: KV = { ...kv, get: (k) => (read.push(k), kv.get(k)), create: (k, v) => kv.create(k, v), replace: (k, v, e) => kv.replace(k, v, e), delete: (k) => kv.delete(k), keys: (p) => kv.keys(p) };
    expect((await cleanup(counting, RUN)).players).toBe(0);
    expect(read.filter((k) => k.startsWith('seen/'))).toEqual([]);
    expect(((await kv.get('board/sayings-type/all'))?.value as { entries: unknown[] }).entries).toHaveLength(1);
  });
});

describe('the follow-ups after #6, in the cleanup (AM.70, AM.71)', () => {
  const RUN = new Date('2027-12-22T03:10:00Z');
  const entries = async (kv: KV, mode: string) => ((await kv.get(`board/${mode}/all`))?.value as { entries: { player: string }[] }).entries;

  it('keeps an id with no record while any of its all-time entries is within the 12 months, and removes all once the latest is older (AM.70)', async () => {
    const kv = new MemoryKV();
    await kv.create('board/sayings-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 2, at: '2026-11-01T00:00:00.000Z' }] });
    await kv.create('board/texts-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 1, at: '2027-10-20T00:00:00.000Z' }] });
    expect((await cleanup(kv, RUN)).players).toBe(0);
    expect(await entries(kv, 'sayings-type')).toHaveLength(1);
    expect(await entries(kv, 'texts-type')).toHaveLength(1);
    // The run 12 months after the newer one.
    expect((await cleanup(kv, new Date('2028-10-21T03:10:00Z'))).players).toBe(1);
    expect(await entries(kv, 'sayings-type')).toEqual([]);
    expect(await entries(kv, 'texts-type')).toEqual([]);
  });

  it('counts an entry whose time cannot be read as set now, whichever board it is on', async () => {
    for (const [first, second] of [
      ['2026-01-01T00:00:00.000Z', 'not a time'],
      ['not a time', '2026-01-01T00:00:00.000Z'],
    ]) {
      const kv = new MemoryKV();
      await kv.create('board/sayings-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 2, at: first }] });
      await kv.create('board/texts-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 1, at: second }] });
      expect((await cleanup(kv, RUN)).players, first).toBe(0);
      expect(await entries(kv, 'sayings-type'), first).toHaveLength(1);
    }
  });

  it('keeps an old stranded entry whose id has a record of sentences with no readable time (AM.71)', async () => {
    const kv = new MemoryKV();
    await kv.create('board/sayings-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 2, at: '2026-01-01T00:00:00.000Z' }] });
    await kv.create('seen/x/texts-type', { v: 1, ids: ['t1'] });
    expect((await cleanup(kv, RUN)).players).toBe(0);
    expect(await entries(kv, 'sayings-type')).toHaveLength(1);
  });

  it('removes a batch with the names freed before the records, so a failure part-way leaves each record (AM.71)', async () => {
    const kv = new MemoryKV();
    await kv.create('player/p', { v: 1, name: 'Ada', best: { 'sayings-type': 1 }, createdAt: 'x', updatedAt: 'x' });
    await kv.create('name/ada', { v: 1, player: 'p' });
    const ops: string[] = [];
    let fail = false;
    const watching: KV = {
      ...kv,
      get: (k) => kv.get(k),
      create: (k, v) => kv.create(k, v),
      replace: (k, v, e) => kv.replace(k, v, e),
      keys: (p) => kv.keys(p),
      delete: async (k) => {
        if (fail && k.startsWith('name/')) throw new Error('store down');
        ops.push(k);
        return kv.delete(k);
      },
    };
    fail = true;
    await expect(forgetMany(watching, [{ id: 'p', name: 'Ada', seen: [] }])).rejects.toThrow('store down');
    expect(await kv.get('player/p')).not.toBeNull();
    fail = false;
    await forgetMany(watching, [{ id: 'p', name: 'Ada', seen: [] }]);
    expect(ops).toEqual(['name/ada', 'player/p']);
  });
});
