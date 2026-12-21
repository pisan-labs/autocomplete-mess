import { describe, expect, it } from 'vitest';
import { bearerToken, supabaseUser } from '../netlify/functions/lib/auth';
import { isBlockedName } from '../netlify/functions/lib/blocklist';
import { cleanup, KEEP_WEEKS } from '../netlify/functions/lib/cleanup';
import { isToken, newRunId, randomId, runKey, sha256Hex } from '../netlify/functions/lib/ids';
import { MemoryKV } from '../netlify/functions/lib/store';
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
  it('removes old runs, past hourly counters and old weekly boards, and keeps the rest', async () => {
    const kv = new MemoryKV();
    const keep = ['run/20261220/a', 'run/20261221/b', 'rate/2026122112/x', 'board/sayings-type/all', 'board/sayings-type/week/2026-W52', 'name/ada', 'player/p'];
    const drop = ['run/20261219/c', 'rate/2026122111/y', 'board/texts-pick/week/2026-W40'];
    for (const k of [...keep, ...drop]) await kv.create(k, {});
    const counts = await cleanup(kv, new Date('2026-12-21T12:30:00Z'));
    expect(counts).toEqual({ runs: 1, rates: 1, weeks: 1 });
    expect((await kv.keys('')).sort()).toEqual([...keep].sort());
    expect(KEEP_WEEKS).toBe(8);
  });
});
