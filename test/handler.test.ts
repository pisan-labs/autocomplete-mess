import { describe, expect, it } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { MAX_BODY_BYTES, MAX_GUESS_CHARS, STARTS_PER_HOUR } from '../netlify/functions/lib/handler';
import { addressPart, OTHER_PER_ADDRESS_HOUR, SCORES_PER_ADDRESS_HOUR, SHARDS, STARTS_PER_ADDRESS_HOUR } from '../netlify/functions/lib/limits';
import { MemoryKV, type KV } from '../netlify/functions/lib/store';
import { sha256Hex } from '../netlify/functions/lib/ids';
import { removeName } from '../netlify/functions/lib/moderate';
import { GAME_DATA_WINDOW_MS, SIGN_IN_AGAIN_FIRST } from '../src/shared/session-age';
import { cleanup } from '../netlify/functions/lib/cleanup';
import { isoWeek } from '../netlify/functions/lib/board';
import { answerOf, finishedRun, handle, harness, sessionSignedIn, TEST_PUZZLES, TOKEN_A, TOKEN_B, USER_ID } from './helpers';

describe('routing', () => {
  it('answers 404 for unknown paths and 405 for the wrong method', async () => {
    const h = harness();
    expect((await h.call('GET', '/api/nope')).status).toBe(404);
    expect((await h.call('GET', '/api/runs')).status).toBe(405);
    expect((await h.call('POST', '/api/board')).status).toBe(405);
  });

  it('accepts a trailing slash', async () => {
    expect((await harness().call('GET', '/api/board/?mode=sayings-type')).status).toBe(200);
  });
});

describe('reading bodies', () => {
  it('reads a body of exactly MAX_BODY_BYTES', async () => {
    const h = harness();
    const pad = 'x'.repeat(MAX_BODY_BYTES - JSON.stringify({ mode: 'sayings-type', token: TOKEN_A, pad: '' }).length);
    const body = JSON.stringify({ mode: 'sayings-type', token: TOKEN_A, pad });
    expect(new TextEncoder().encode(body).length).toBe(MAX_BODY_BYTES);
    expect((await h.call('POST', '/api/runs', body)).status).toBe(201);
  });

  it('refuses one byte more, by its declared length', async () => {
    const h = harness();
    const r = await h.call('POST', '/api/runs', 'x'.repeat(MAX_BODY_BYTES + 1), { 'content-length': String(MAX_BODY_BYTES + 1) });
    expect(r.status).toBe(413);
  });

  it('refuses one byte more when no length is declared, without reading on', async () => {
    const h = harness();
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1024).fill(32));
        if (pulled > 100) c.close();
      },
    });
    const req = new Request('http://localhost/api/runs', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    const res = await handle(req, h.deps);
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it('refuses a body that is not a JSON object', async () => {
    const h = harness();
    expect((await h.call('POST', '/api/runs', '{not json')).status).toBe(400);
    expect((await h.call('POST', '/api/runs', '[1,2]')).body.error).toBe('bad-json');
    expect((await h.call('POST', '/api/runs', 'null')).body.error).toBe('bad-json');
  });

  it('takes an empty body as {}', async () => {
    expect((await harness().call('POST', '/api/runs')).body.error).toBe('bad-mode');
  });
});

describe('starting a run', () => {
  it('gives the first sentence of the deck asked for, and never its answer', async () => {
    const h = harness();
    const r = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ mode: 'sayings-type', streak: 0, poolSize: 3, puzzle: { id: 's1', words: 11, level: 1 } });
    expect(JSON.stringify(r.body)).not.toContain('worth two');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    const t = await h.call('POST', '/api/runs', { mode: 'texts-pick', token: TOKEN_A });
    expect(t.body).toMatchObject({ poolSize: 1, puzzle: { id: 't2' } });
    expect((t.body.puzzle as { choices: string[] }).choices).toHaveLength(4);
  });

  it('refuses an unknown mode', async () => {
    expect((await harness().call('POST', '/api/runs', { mode: 'sayings-drag', token: TOKEN_A })).status).toBe(400);
  });

  it('answers 503 when a deck is empty', async () => {
    const h = harness({ puzzles: TEST_PUZZLES.filter((p) => p.deck === 'sayings') });
    expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A })).body.error).toBe('no-puzzles');
  });

  it(`allows ${STARTS_PER_HOUR} new runs an hour per player, and others behind the same address go on`, async () => {
    const h = harness({ clientIp: '203.0.113.9' });
    for (let i = 0; i < STARTS_PER_HOUR; i++) expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A })).status).toBe(201);
    const r = await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A });
    expect(r.status).toBe(429);
    expect(r.body.error).toBe('slow-down');
    // A classmate behind the same school address is not stopped (review of main, AM.2).
    expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_B })).status).toBe(201);
    // The next hour, the first player plays again.
    h.clock.now = new Date('2026-12-21T13:00:00Z');
    expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A })).status).toBe(201);
  });

  /** The keys of an address's counter: SHARDS of them, each holding its share. */
  async function addressCounters(h: ReturnType<typeof harness>, kind: 'start' | 'score' | 'other', ip: string) {
    const hour = h.clock.now.toISOString().slice(0, 13).replace(/[-T]/g, '');
    const salt = ((await h.kv.get(`salt/${hour}`))?.value as { salt: string }).salt;
    const who = (await sha256Hex(`${salt}:${addressPart(ip)}`)).slice(0, 16);
    return Array.from({ length: SHARDS }, (_, i) => `rate/${hour}/${kind}-address/${who}/${i}`);
  }

  async function addressCount(h: ReturnType<typeof harness>, kind: 'start' | 'score' | 'other', ip: string) {
    let n = 0;
    for (const key of await addressCounters(h, kind, ip)) n += ((await h.kv.get(key))?.value as { n?: number } | undefined)?.n ?? 0;
    return n;
  }

  async function fillAddress(h: ReturnType<typeof harness>, kind: 'start' | 'score' | 'other', ip: string, limit: number) {
    for (const key of await addressCounters(h, kind, ip)) {
      const hit = await h.kv.get(key);
      const value = { n: Math.ceil(limit / SHARDS) };
      if (hit) await h.kv.replace(key, value, hit.etag);
      else await h.kv.create(key, value);
    }
  }

  it(`allows ${STARTS_PER_ADDRESS_HOUR} new runs an hour per address, and keeps no address`, async () => {
    const h = harness({ clientIp: '203.0.113.9' });
    expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A })).status).toBe(201);
    expect(await addressCount(h, 'start', '203.0.113.9')).toBe(1);
    await fillAddress(h, 'start', '203.0.113.9', STARTS_PER_ADDRESS_HOUR);
    const r = await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_B });
    expect(r.status).toBe(429);
    expect(r.body.message).toMatch(/your network/);
    // Another address is not affected; nothing stored names either address.
    h.deps.clientIp = '198.51.100.4';
    expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_B })).status).toBe(201);
    expect((await h.kv.keys('')).join()).not.toMatch(/203\.0\.113|198\.51\.100/);
  });

  it('spreads an address’s count: when its share is full, a request counts on the next key', async () => {
    const h = harness({ clientIp: '203.0.113.9' });
    await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A });
    const [k0, k1] = await addressCounters(h, 'start', '203.0.113.9');
    await h.kv.replace(k0, { n: Math.ceil(STARTS_PER_ADDRESS_HOUR / SHARDS) }, (await h.kv.get(k0))!.etag);
    expect((await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_B })).status).toBe(201);
    expect((await h.kv.get(k1))?.value).toEqual({ n: 1 });
  });

  it('counts an IPv6 visitor by their /64', async () => {
    const h = harness({ clientIp: '2001:db8:1:2::a' });
    await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A });
    h.deps.clientIp = '2001:0db8:0001:0002:ffff:0:0:1';
    await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_B });
    expect(await addressCount(h, 'start', '2001:db8:1:2::a')).toBe(2);
  });

  it('answers 201 or 429, never 503, to thirty starts sent at once from one address', async () => {
    const h = harness({ clientIp: '203.0.113.9' });
    // Every read waits a turn, so the thirty read the counter before any writes it.
    const slow: KV = {
      get: async (k) => {
        await new Promise((r) => setTimeout(r, 0));
        return h.kv.get(k);
      },
      create: (k, v) => h.kv.create(k, v),
      replace: (k, v, e) => h.kv.replace(k, v, e),
      delete: (k) => h.kv.delete(k),
      keys: (p) => h.kv.keys(p),
    };
    h.deps.kv = slow;
    const tokens = Array.from({ length: 30 }, (_, i) => String.fromCharCode(65 + (i % 26)).repeat(42) + String(i % 10));
    const answers = await Promise.all(tokens.map((token) => h.call('POST', '/api/runs', { mode: 'texts-type', token })));
    expect(answers.map((a) => a.status).filter((s) => s !== 201 && s !== 429)).toEqual([]);
  });

  it('counts Forget me and my data per address too, and names on the board as many as games (AM.27)', async () => {
    const h = harness({ clientIp: '203.0.113.9' });
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A })).status).toBe(200);
    expect((await h.call('POST', '/api/mine', { token: TOKEN_A })).status).toBe(200);
    expect(await addressCount(h, 'other', '203.0.113.9')).toBe(2);
    await fillAddress(h, 'other', '203.0.113.9', OTHER_PER_ADDRESS_HOUR);
    for (const [path, body] of [['/api/forget', { token: TOKEN_A }], ['/api/me', { token: TOKEN_A }], ['/api/mine', { token: TOKEN_A }]] as const) {
      expect((await h.call('POST', path, body)).status, path).toBe(429);
    }
    // Names have their own count, at the games' limit: a full 'other' count does not stop them.
    const runId = await finishedRun(h, 1);
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' })).status).toBe(200);
    expect(SCORES_PER_ADDRESS_HOUR).toBe(STARTS_PER_ADDRESS_HOUR);
    await fillAddress(h, 'score', '203.0.113.9', SCORES_PER_ADDRESS_HOUR);
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' })).status).toBe(429);
  });

  it('answers 503 when the store cannot create the run', async () => {
    const h = harness();
    h.deps.kv = { ...h.kv, create: async () => false, get: (k) => h.kv.get(k), replace: (k, v, e) => h.kv.replace(k, v, e), delete: (k) => h.kv.delete(k), keys: (p) => h.kv.keys(p) };
    expect((await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A })).status).toBe(503);
  });
});

describe('a new game after earlier ones', () => {
  async function playThrough(h: ReturnType<typeof harness>, mode: string, token?: string, headers?: Record<string, string>) {
    const start = await h.call('POST', '/api/runs', token ? { mode, token } : { mode }, headers);
    const runId = start.body.runId as string;
    const first = (start.body.puzzle as { id: string }).id;
    await h.call('POST', '/api/runs/give-up', { runId });
    return first;
  }

  // Three level-1 sentences more in sayings-type, so a streak of 0 has a cycle to go through.
  const roomy = () =>
    harness({
      puzzles: [
        ...TEST_PUZZLES,
        { id: 's6', deck: 'sayings', style: 'type', level: 1, answer: 'Look before you leap', mess: 'Loop befire yew lean' },
        { id: 's7', deck: 'sayings', style: 'type', level: 1, answer: 'Haste makes waste', mess: 'Hasty males wasps' },
      ],
    });

  it('shows the player level-1 sentences they have not been shown, until all have been', async () => {
    const h = roomy();
    // Level 1 is s1, s6, s7; rng 0 picks the first that fits.
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s1');
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s6');
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s7');
    // All three shown: level 1 starts again, and stays level 1 (review of main, AM.18).
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s1');
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s6');
    // Another player starts from the beginning; with no token, no game starts (AM.4).
    expect(await playThrough(h, 'sayings-type', TOKEN_B)).toBe('s1');
    expect((await h.call('POST', '/api/runs', { mode: 'sayings-type' })).body.error).toBe('bad-token');
  });

  it('keeps each game’s record apart', async () => {
    const h = harness();
    await playThrough(h, 'sayings-type', TOKEN_A);
    expect(await playThrough(h, 'sayings-pick', TOKEN_A)).toBe('s4');
  });

  it('counts a sentence when it is shown: a game left open does not bring it back (AM.17)', async () => {
    const h = roomy();
    // s1 is solved (its answer shown), s6 is on screen, and the tab is closed.
    const start = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    const r = await h.call('POST', '/api/runs/guess', { runId: start.body.runId, guess: answerOf((start.body.puzzle as { mess: string }).mess) });
    expect((r.body.next as { id: string }).id).toBe('s6');
    expect((await h.kv.get(`seen/${await sha256Hex(`player:${TOKEN_A}`)}/sayings-type`))?.value).toEqual({ v: 1, ids: ['s1', 's6'], at: '2026-12-21T12:00:00.000Z' });
    // The next game opens on the one level-1 sentence not yet shown.
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s7');
  });

  it('a record write that fails after a right answer does not end the game (AM.24)', async () => {
    const h = roomy();
    const start = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    const real = h.kv;
    h.deps.kv = {
      get: (k) => real.get(k),
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => (k.startsWith('seen/') ? Promise.reject(new Error('blobs down')) : real.replace(k, v, e)),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    const r = await h.call('POST', '/api/runs/guess', { runId: start.body.runId, guess: answerOf((start.body.puzzle as { mess: string }).mess) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ result: 'correct', streak: 1 });
  });

  it('two games of one mode open at once do not wipe a level’s record (AM.25)', async () => {
    const h = roomy();
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // s1, left
    const a = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // s6: game A
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // s7: game B, another tab
    // Game A solves s6 and is served s7, new to its own copy but already on record from game B.
    expect((a.body.puzzle as { id: string }).id).toBe('s6');
    const r = await h.call('POST', '/api/runs/guess', { runId: a.body.runId, guess: 'Look before you leap' });
    expect((r.body.next as { id: string }).id).toBe('s7');
    // That is not "level 1 had nothing new": s1 stays on record.
    const ids = ((await h.kv.get(`seen/${await sha256Hex(`player:${TOKEN_A}`)}/sayings-type`))?.value as { ids: string[] }).ids;
    expect([...ids].sort()).toEqual(['s1', 's6', 's7']);
  });

  it('a game open in another tab does not write the record back after Forget me (AM.12)', async () => {
    const h = roomy();
    const s = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    await h.call('POST', '/api/forget', { token: TOKEN_A });
    await h.call('POST', '/api/runs/guess', { runId: s.body.runId, guess: answerOf((s.body.puzzle as { mess: string }).mess) });
    expect(await h.kv.keys('seen/')).toEqual([]);
  });

  it('a record write that fails at the start answers 503 and starts no game (AM.35)', async () => {
    const h = roomy();
    const real = h.kv;
    h.deps.kv = {
      get: (k) => real.get(k),
      create: (k, v) => (k.startsWith('seen/') ? Promise.reject(new Error('blobs down')) : real.create(k, v)),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    expect((await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A })).status).toBe(503);
    expect(await real.keys('run/')).toEqual([]);
  });

  it('restarts a level’s cycle at a right answer when the level has nothing new left (AM.36)', async () => {
    // Two level-2 sentences in sayings-type, both shown in earlier games.
    const h = harness({
      puzzles: [...TEST_PUZZLES, { id: 's9', deck: 'sayings', style: 'type', level: 2, answer: 'Every dog has its day', mess: 'Ever dot his its dry' }],
    });
    const me = await sha256Hex(`player:${TOKEN_A}`);
    await h.kv.create(`seen/${me}/sayings-type`, { v: 1, ids: ['s2', 's9'] });
    const start = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // s1, level 1
    // Solved: level 1 has nothing left in this run, so level 2, which has nothing new: its cycle starts again.
    const r = await h.call('POST', '/api/runs/guess', { runId: start.body.runId, guess: answerOf((start.body.puzzle as { mess: string }).mess) });
    expect((r.body.next as { id: string }).id).toBe('s2');
    const ids = ((await h.kv.get(`seen/${me}/sayings-type`))?.value as { ids: string[] }).ids;
    expect([...ids].sort()).toEqual(['s1', 's2']);
  });

  it('a game left open at its first sentence counts that sentence too', async () => {
    const h = roomy();
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s6');
  });

  it('follows a signed-in player, and an expired sign-in falls back to the device', async () => {
    const h = roomy();
    const session = { authorization: 'Bearer good.session.token' };
    expect(await playThrough(h, 'sayings-type', TOKEN_A, session)).toBe('s1');
    expect(await playThrough(h, 'sayings-type', TOKEN_B, session)).toBe('s6');
    expect(await playThrough(h, 'sayings-type', TOKEN_A, { authorization: 'Bearer expired.session.token' })).toBe('s1');
    expect(await playThrough(h, 'sayings-type', TOKEN_A)).toBe('s6');
  });

  it('a device’s record joins the account on sign-in, and Forget me clears it', async () => {
    const h = roomy();
    const session = { authorization: 'Bearer good.session.token' };
    await playThrough(h, 'sayings-type', TOKEN_A);
    await h.call('POST', '/api/me', { token: TOKEN_A }, session);
    expect(await h.kv.keys('seen/')).toHaveLength(1);
    expect(await playThrough(h, 'sayings-type', TOKEN_B, session)).toBe('s6');
    expect((await h.call('POST', '/api/forget', { token: TOKEN_B }, session)).body).toEqual({ forgotten: true, onBoard: false });
    expect(await h.kv.keys('seen/')).toEqual([]);
    expect(await playThrough(h, 'sayings-type', TOKEN_B, session)).toBe('s1');
  });
});

describe('answering', () => {
  async function started(mode = 'sayings-type') {
    const h = harness();
    const r = await h.call('POST', '/api/runs', { mode, token: TOKEN_A });
    return { h, runId: r.body.runId as string, puzzle: r.body.puzzle as { mess: string; choices?: string[] } };
  }

  it('Type it: right, close, right again, then wrong', async () => {
    const { h, runId, puzzle } = await started();
    const r1 = await h.call('POST', '/api/runs/guess', { runId, guess: answerOf(puzzle.mess) });
    expect(r1.body).toMatchObject({ result: 'correct', streak: 1 });
    const next = r1.body.next as { mess: string };
    const r2 = await h.call('POST', '/api/runs/guess', { runId, guess: `${answerOf(next.mess)}x` });
    expect(r2.body).toEqual({ result: 'close', streak: 1 });
    const r3 = await h.call('POST', '/api/runs/guess', { runId, guess: answerOf(next.mess) });
    expect(r3.body).toMatchObject({ result: 'correct', streak: 2 });
    const r4 = await h.call('POST', '/api/runs/guess', { runId, guess: 'no idea' });
    expect(r4.body).toMatchObject({ result: 'wrong', streak: 2 });
    expect((await h.call('POST', '/api/runs/guess', { runId, guess: 'again' })).body.error).toBe('run-over');
  });

  it('solving the whole deck ends a perfect run', async () => {
    const { h, runId, puzzle } = await started('texts-type');
    const r = await h.call('POST', '/api/runs/guess', { runId, guess: answerOf(puzzle.mess) });
    expect(r.body).toMatchObject({ result: 'correct', streak: 1, next: null });
    expect((await h.call('POST', '/api/runs/give-up', { runId })).body.error).toBe('run-over');
  });

  it('Pick it: takes the index of a choice, and only an index', async () => {
    const { h, runId, puzzle } = await started('sayings-pick');
    expect((await h.call('POST', '/api/runs/guess', { runId, guess: answerOf(puzzle.mess) })).body.error).toBe('bad-choice');
    for (const choice of [-1, 4, 1.5, '0']) expect((await h.call('POST', '/api/runs/guess', { runId, choice })).body.error).toBe('bad-choice');
    const right = puzzle.choices!.indexOf(answerOf(puzzle.mess));
    expect((await h.call('POST', '/api/runs/guess', { runId, choice: right })).body).toMatchObject({ result: 'correct', streak: 1 });
  });

  it('refuses an empty or overlong guess, and counts characters, not bytes', async () => {
    const { h, runId } = await started();
    expect((await h.call('POST', '/api/runs/guess', { runId, guess: '  ' })).body.error).toBe('bad-guess');
    expect((await h.call('POST', '/api/runs/guess', { runId })).body.error).toBe('bad-guess');
    expect((await h.call('POST', '/api/runs/guess', { runId, guess: 'x'.repeat(MAX_GUESS_CHARS + 1) })).body.error).toBe('bad-guess');
    // 300 two-byte letters fit the character limit (and the byte cap).
    expect((await h.call('POST', '/api/runs/guess', { runId, guess: 'é'.repeat(MAX_GUESS_CHARS) })).body.result).toBe('wrong');
  });

  it('says a game has expired when the run is unknown or the id is malformed', async () => {
    const h = harness();
    expect((await h.call('POST', '/api/runs/guess', { runId: '20261221-AAAAAAAAAAAAAAAAAAAAAA', guess: 'x' })).status).toBe(404);
    expect((await h.call('POST', '/api/runs/guess', { runId: 'nope', guess: 'x' })).body.error).toBe('bad-run');
  });

  it('refuses the second of two answers sent at once', async () => {
    const { h, runId, puzzle } = await started();
    // Both read the run before either writes.
    const kv = h.kv;
    let gate: () => void = () => {};
    const both = new Promise<void>((resolve) => (gate = resolve));
    let reads = 0;
    h.deps.kv = {
      ...kv,
      get: async (k) => {
        const v = await kv.get(k);
        if (k.startsWith('run/') && ++reads === 2) gate();
        if (k.startsWith('run/')) await both;
        return v;
      },
      create: (k, v) => kv.create(k, v),
      replace: (k, v, e) => kv.replace(k, v, e),
      delete: (k) => kv.delete(k),
      keys: (p) => kv.keys(p),
    } satisfies KV;
    const [a, b] = await Promise.all([
      h.call('POST', '/api/runs/guess', { runId, guess: answerOf(puzzle.mess) }),
      h.call('POST', '/api/runs/guess', { runId, guess: answerOf(puzzle.mess) }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a.body.error, b.body.error]).toContain('busy');
    expect((await kv.get(`run/20261221/${runId.slice(9)}`))?.value).toMatchObject({ streak: 1 });
  });

  it('tells the player when their sentence was retired by a new deploy', async () => {
    const { h, runId } = await started();
    h.deps.puzzles = TEST_PUZZLES.filter((p) => p.id !== 's1');
    expect((await h.call('POST', '/api/runs/guess', { runId, guess: 'x' })).body.error).toBe('puzzle-retired');
  });

  it('answers 503 in plain words when the store fails, and logs why', async () => {
    const logs: string[] = [];
    const broken = new MemoryKV();
    broken.get = async () => {
      throw new Error('blobs down');
    };
    const h = harness({ kv: broken, log: (m) => logs.push(m) });
    const r = await h.call('POST', '/api/runs/give-up', { runId: '20261221-AAAAAAAAAAAAAAAAAAAAAA' });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/try again/);
    expect(logs).toEqual(['api give-up: Error: blobs down']);
  });
});

describe('scores', () => {
  it('puts a finished run on its mode’s boards and the player’s record', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    const r = await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: '  Ada   L ' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ mode: 'sayings-type', name: 'Ada L', streak: 2, best: 2, rank: 1, weekRank: 1, week: '2026-W52' });
    expect(r.body.board).toEqual([{ rank: 1, name: 'Ada L', best: 2 }]);
    const all = await h.call('GET', '/api/board?mode=sayings-type&period=all');
    expect(all.body.entries).toEqual(r.body.board);
    expect(all.headers.get('cache-control')).toBe('public, max-age=10');
    expect((await h.call('GET', '/api/board?mode=texts-type')).body.entries).toEqual([]);
    expect(await h.call('POST', '/api/me', { token: TOKEN_A })).toMatchObject({ body: { name: 'Ada L', best: { 'sayings-type': 2 } } });
  });

  it('counts a run once, even when sent twice', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    const first = await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' });
    const again = await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' });
    expect(again.status).toBe(200);
    expect(again.body.board).toEqual(first.body.board);
    expect((await h.call('POST', '/api/me', { token: TOKEN_A })).body).toEqual({ name: 'Ada', best: { 'sayings-type': 1 } });
  });

  it('only the player who started a game can score it (AM.4)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2, 'sayings-type', TOKEN_A);
    const r = await h.call('POST', '/api/scores', { runId, token: TOKEN_B, name: 'Bea' });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('not-your-game');
    expect(await h.kv.get('name/bea')).toBeNull();
    // Signed in, a game this device began before signing in is still theirs.
    const session = { authorization: 'Bearer good.session.token' };
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' }, session)).status).toBe(200);
  });

  it('a score that fails part-way can be sent again, and finishes (AM.5)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    const real = h.kv;
    let failBoards = true;
    h.deps.kv = {
      get: (k) => real.get(k),
      create: (k, v) => (failBoards && k.startsWith('board/') ? Promise.reject(new Error('blobs down')) : real.create(k, v)),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' })).status).toBe(503);
    failBoards = false;
    const retry = await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ name: 'Ada', rank: 1, weekRank: 1 });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toMatchObject([{ name: 'Ada', best: 2 }]);
  });

  it('of two scores of one game sent at once, the loser gives back the name it took', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    // The two reads of the run wait for each other, so both read it before either marks it.
    const real = h.kv;
    let release: () => void = () => {};
    const bothRead = new Promise<void>((r) => (release = r));
    let reads = 0;
    h.deps.kv = {
      get: async (k) => {
        if (k.startsWith('run/') && reads < 2) {
          const hit = await real.get(k);
          if (++reads === 2) release();
          await bothRead;
          return hit;
        }
        return real.get(k);
      },
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    const [a, b] = await Promise.all([
      h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' }),
      h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Bea' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? 'ada' : 'bea';
    const loser = winner === 'ada' ? 'bea' : 'ada';
    expect(await h.kv.get(`name/${winner}`)).not.toBeNull();
    expect(await h.kv.get(`name/${loser}`)).toBeNull();
  });

  // Review round 2, AM.21: every send holds the name to the same checks.
  it('a game sent again does not bring back a name the owner removed', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    await removeName(h.kv, 'Ada');
    for (const name of ['Ada', 'Whatever']) {
      const again = await h.call('POST', '/api/scores', { runId, name, token: TOKEN_A });
      if (name === 'Ada') expect(again.body.error).toBe('name-blocked');
      else expect(again.status).toBe(200);
    }
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toEqual([{ rank: 1, name: 'Whatever', best: 1 }]);
    expect((await h.kv.get('name/ada'))?.value).toEqual({ v: 1, removed: true });
  });

  it('a game sent again does not take back a name someone else now holds', async () => {
    const h = harness();
    const r1 = await finishedRun(h, 1);
    await h.call('POST', '/api/scores', { runId: r1, name: 'Ada', token: TOKEN_A });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type'), name: 'Zed', token: TOKEN_A });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), name: 'Ada', token: TOKEN_B });
    expect((await h.call('POST', '/api/scores', { runId: r1, name: 'Ada', token: TOKEN_A })).body.error).toBe('name-taken');
    const names = ((await h.call('GET', '/api/board?mode=sayings-type')).body.entries as { name: string }[]).map((e) => e.name).sort();
    expect(names).toEqual(['Ada', 'Zed']);
    expect(await h.kv.get('name/zed')).not.toBeNull();
  });

  it('a retry finishes a rename the first send did not reach (AM.22)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), name: 'Ada', token: TOKEN_A });
    const runId = await finishedRun(h, 1, 'texts-type');
    const real = h.kv;
    let fail = true;
    h.deps.kv = {
      get: (k) => real.get(k),
      create: (k, v) => (fail && k.startsWith('board/texts-type') ? Promise.reject(new Error('blobs down')) : real.create(k, v)),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    expect((await h.call('POST', '/api/scores', { runId, name: 'Ada L', token: TOKEN_A })).status).toBe(503);
    fail = false;
    expect((await h.call('POST', '/api/scores', { runId, name: 'Ada L', token: TOKEN_A })).status).toBe(200);
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toMatchObject([{ name: 'Ada L' }]);
    expect((await h.call('GET', '/api/board?mode=sayings-type&period=week')).body.entries).toMatchObject([{ name: 'Ada L' }]);
    expect(await h.kv.get('name/ada')).toBeNull();
  });

  it('a rename with a game from last week also renames this week’s board of that game', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 3), name: 'Old', token: TOKEN_A });
    h.clock.now = new Date('2026-12-27T23:59:00Z');
    const lastWeek = await finishedRun(h, 1);
    h.clock.now = new Date('2026-12-28T00:01:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), name: 'Old', token: TOKEN_A });
    await h.call('POST', '/api/scores', { runId: lastWeek, name: 'New', token: TOKEN_A });
    expect((await h.call('GET', '/api/board?mode=sayings-type&period=week')).body.entries).toMatchObject([{ name: 'New' }]);
    expect(await h.kv.get('name/old')).toBeNull();
  });

  it('of two sends of one game under one name, the loser leaves the winner’s name reserved (AM.23)', async () => {
    const h = harness();
    // A holds "Ada" already from another game, so one send finds the slot its own.
    const runId = await finishedRun(h, 1);
    const real = h.kv;
    let release: () => void = () => {};
    const bothRead = new Promise<void>((r) => (release = r));
    let reads = 0;
    // The send that takes the name writes the run only after the other send has: it loses. Each send is
    // told apart by its async context, and ordered by a promise, not the clock (review round 3, AM.36).
    const sends = new AsyncLocalStorage<string>();
    let taker: string | undefined;
    let otherWrote: () => void = () => {};
    const other = new Promise<void>((r) => (otherWrote = r));
    const deleted: string[] = [];
    h.deps.kv = {
      get: async (k) => {
        if (k.startsWith('run/') && reads < 2) {
          const hit = await real.get(k);
          if (++reads === 2) release();
          await bothRead;
          return hit;
        }
        return real.get(k);
      },
      create: async (k, v) => {
        const made = await real.create(k, v);
        if (k === 'name/ada' && made) taker = sends.getStore();
        return made;
      },
      replace: async (k, v, e) => {
        if (!k.startsWith('run/')) return real.replace(k, v, e);
        if (sends.getStore() === taker) {
          await other;
          return real.replace(k, v, e);
        }
        const ok = await real.replace(k, v, e);
        otherWrote();
        return ok;
      },
      delete: async (k) => {
        deleted.push(k);
        return real.delete(k);
      },
      keys: (p) => real.keys(p),
    };
    const answers = await Promise.all(
      ['one', 'two'].map((id) => sends.run(id, () => h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' }))),
    );
    expect(taker).toBeDefined();
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    // The loser took the name, and left it to the winner.
    expect(answers[taker === 'one' ? 0 : 1].status).toBe(409);
    expect(deleted).toEqual([]);
    expect((await real.get('name/ada'))?.value).toMatchObject({ player: await sha256Hex(`player:${TOKEN_A}`) });
  });

  it('a game sent again under the name held before it renames the other games’ entries too (AM.33)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), name: 'Ada', token: TOKEN_A });
    const texts = await finishedRun(h, 1, 'texts-type');
    await h.call('POST', '/api/scores', { runId: texts, name: 'Bob', token: TOKEN_A });
    expect((await h.call('POST', '/api/scores', { runId: texts, name: 'Ada', token: TOKEN_A })).status).toBe(200);
    for (const q of ['mode=sayings-type', 'mode=sayings-type&period=week', 'mode=texts-type']) {
      expect((await h.call('GET', `/api/board?${q}`)).body.entries, q).toMatchObject([{ name: 'Ada' }]);
    }
    expect(await h.kv.get('name/bob')).toBeNull();
  });

  it('a failed first send, then another name: the first name is given back (AM.34)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    const real = h.kv;
    let fail = true;
    h.deps.kv = {
      get: (k) => real.get(k),
      create: (k, v) => (fail && k.startsWith('player/') ? Promise.reject(new Error('blobs down')) : real.create(k, v)),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    expect((await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A })).status).toBe(503);
    fail = false;
    expect((await h.call('POST', '/api/scores', { runId, name: 'Bob', token: TOKEN_A })).status).toBe(200);
    expect(await h.kv.get('name/ada')).toBeNull();
    expect(await h.kv.get('name/bob')).not.toBeNull();
  });

  it('puts a game on the week it ended in, not the week it was sent', async () => {
    const h = harness();
    h.clock.now = new Date('2026-12-27T23:59:00Z');
    const runId = await finishedRun(h, 1);
    h.clock.now = new Date('2026-12-28T00:01:00Z');
    const r = await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' });
    expect(r.body).toMatchObject({ week: '2026-W53', weekRank: null, weekBoard: [] });
    expect(await h.kv.get('board/sayings-type/week/2026-W52')).not.toBeNull();
    expect(await h.kv.get('board/sayings-type/week/2026-W53')).toBeNull();
  });

  it('refuses a run still playing, a streak of 0, and bad tokens', async () => {
    const h = harness();
    const playing = (await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A })).body.runId;
    expect((await h.call('POST', '/api/scores', { runId: playing, token: TOKEN_A, name: 'Ada' })).body.error).toBe('run-not-over');
    const zero = await finishedRun(h, 0);
    expect((await h.call('POST', '/api/scores', { runId: zero, token: TOKEN_A, name: 'Ada' })).body.error).toBe('no-score');
    expect((await h.call('POST', '/api/scores', { runId: zero, token: 'short', name: 'Ada' })).body.error).toBe('bad-token');
  });

  it('checks the name: rules, the word filter, and who holds it', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A })).body.error).toBe('bad-name');
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'A' })).status).toBe(422);
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'sh1thead' })).body.error).toBe('name-blocked');
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' })).status).toBe(200);
    const other = await finishedRun(h, 1, 'sayings-type', TOKEN_B);
    expect((await h.call('POST', '/api/scores', { runId: other, token: TOKEN_B, name: 'ada' })).body.error).toBe('name-taken');
    // The refused run can still go on the board under another name.
    expect((await h.call('POST', '/api/scores', { runId: other, token: TOKEN_B, name: 'Bea' })).status).toBe(200);
  });

  it('a new name frees the old one and follows the player to every board', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    const r = await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Countess' });
    // A shorter streak keeps the best, under the new name.
    expect(r.body).toMatchObject({ name: 'Countess', streak: 1, best: 2, board: [{ name: 'Countess', best: 2 }] });
    expect((await h.call('GET', '/api/board?mode=texts-type')).body.entries).toMatchObject([{ name: 'Countess', best: 1 }]);
    // Ada is free again.
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), token: TOKEN_B, name: 'Ada' })).status).toBe(200);
  });

  it('keeps all-time and weekly boards apart', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    h.clock.now = new Date('2026-12-28T09:00:00Z');
    const r = await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), token: TOKEN_B, name: 'Bea' });
    expect(r.body).toMatchObject({ rank: 2, weekRank: 1, week: '2026-W53' });
    expect((await h.call('GET', '/api/board?mode=sayings-type&period=week')).body).toMatchObject({ week: '2026-W53', entries: [{ name: 'Bea' }] });
  });
});

describe('signed in, with a device not yet merged (review of main, AM.10)', () => {
  const session = { authorization: 'Bearer good.session.token' };
  const down = { authorization: 'Bearer down.session.token' };

  async function deviceOnBoard(h: ReturnType<typeof harness>) {
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), token: TOKEN_A, name: 'Ada' });
    // The merge on sign-in fails once.
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, down)).status).toBe(503);
  }

  it('Forget me (and so Delete my account) removes the device’s name and streaks with the account’s', async () => {
    const h = harness();
    await deviceOnBoard(h);
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A }, session)).body).toEqual({ forgotten: true, onBoard: true });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
    expect(await h.kv.keys('player/')).toEqual([]);
    expect(await h.kv.keys('seen/')).toEqual([]);
  });

  it('the next signed-in start makes up the failed merge', async () => {
    const h = harness();
    await deviceOnBoard(h);
    await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A }, session);
    const account = await sha256Hex(`user:${USER_ID}`);
    expect((await h.kv.get(`player/${account}`))?.value).toMatchObject({ name: 'Ada' });
    expect(await h.kv.get(`player/${await sha256Hex(`player:${TOKEN_A}`)}`)).toBeNull();
  });

  it('a signed-in score makes it up too, so the device’s own name is not "someone else’s"', async () => {
    const h = harness();
    await deviceOnBoard(h);
    const runId = (await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A })).body.runId as string;
    await h.call('POST', '/api/runs/give-up', { runId });
    const solved = await finishedRun(h, 1, 'texts-type');
    expect((await h.call('POST', '/api/scores', { runId: solved, token: TOKEN_A, name: 'Ada' }, session)).status).toBe(200);
  });

  it('a game begun before signing in keeps recording, under the account, after the merge (AM.35)', async () => {
    const h = harness();
    const start = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    await h.call('POST', '/api/me', { token: TOKEN_A }, session);
    await h.call('POST', '/api/runs/guess', { runId: start.body.runId, guess: answerOf((start.body.puzzle as { mess: string }).mess) });
    const account = await sha256Hex(`user:${USER_ID}`);
    expect(((await h.kv.get(`seen/${account}/sayings-type`))?.value as { ids: string[] }).ids).toEqual(['s1', 's2']);
    expect(await h.kv.keys(`seen/${await sha256Hex(`player:${TOKEN_A}`)}/`)).toEqual([]);
    // Forget me signed in clears the account's record and the device's forwarding note.
    await h.call('POST', '/api/forget', { token: TOKEN_A }, session);
    expect(await h.kv.keys('seen/')).toEqual([]);
    expect(await h.kv.keys('moved/')).toEqual([]);
  });

  it('a game put on the board by the device is not counted again by its account (AM.36)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' });
    const again = await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' }, session);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('already-submitted');
  });
});

describe('the session token’s shape (review of main, AM.16)', () => {
  it('refuses a bearer that is not three dot-separated parts, without asking the auth service', async () => {
    const asked: string[] = [];
    const h = harness({ verifyUser: async (t) => (asked.push(t), { kind: 'user', id: USER_ID }) });
    for (const bad of ['any-ten-characters', 'twoparts.onlyhere', 'aa.bb.cc.dd', 'aaa..bbb.ccc', 'aa.bb.c/d=']) {
      const r = await h.call('POST', '/api/me', { token: TOKEN_A }, { authorization: `Bearer ${bad}` });
      expect(r.status, bad).toBe(401);
    }
    expect(asked).toEqual([]);
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, { authorization: 'Bearer aaa.bbb.cccc' })).status).toBe(200);
    expect(asked).toEqual(['aaa.bbb.cccc']);
  });
});

describe('signed-in players', () => {
  const session = { authorization: 'Bearer good.session.token' };

  it('are their account, not their device', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' }, session);
    // Another device, same account: same player.
    expect((await h.call('POST', '/api/me', { token: TOKEN_B }, session)).body).toEqual({ name: 'Ada', best: { 'sayings-type': 2 } });
    // The first device without the session is someone else.
    expect((await h.call('POST', '/api/me', { token: TOKEN_A })).body).toEqual({ name: null, best: {} });
    // And the account keeps its name against a device player.
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' })).body.error).toBe('name-taken');
  });

  it('take over this device’s streaks and name when they sign in', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    const me = await h.call('POST', '/api/me', { token: TOKEN_A }, session);
    expect(me.body).toEqual({ name: 'Ada', best: { 'sayings-type': 2, 'texts-type': 1 } });
    // The device on its own is now nobody; the account holds the name and the entries.
    expect((await h.call('POST', '/api/me', { token: TOKEN_A })).body).toEqual({ name: null, best: {} });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toMatchObject([{ name: 'Ada', best: 2 }]);
    // Signed in, the name is theirs: a better run updates the same entry.
    const r = await h.call('POST', '/api/scores', { runId: await finishedRun(h, 3, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' }, session);
    expect(r.body).toMatchObject({ best: 3, board: [{ name: 'Ada', best: 3 }] });
    expect((r.body.board as unknown[]).length).toBe(1);
  });

  it('keep their own name when a device with another name joins, and free the device’s name', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), token: TOKEN_B, name: 'Bea' }, session);
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 3, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    const me = await h.call('POST', '/api/me', { token: TOKEN_A }, session);
    expect(me.body).toEqual({ name: 'Bea', best: { 'sayings-type': 3 } });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toEqual([
      { rank: 1, name: 'Bea', best: 3 },
    ]);
    expect(await h.kv.get('name/ada')).toBeNull();
    // Nothing more to adopt the second time.
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, session)).body).toEqual(me.body);
  });

  it('get 401 for an expired session and 503 when sign-in cannot be checked', async () => {
    const h = harness();
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, { authorization: 'Bearer expired.session.token' })).body.error).toBe('signed-out');
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, { authorization: 'Bearer down.session.token' })).status).toBe(503);
  });

  it('get 401 while sign-in is switched off', async () => {
    const h = harness({ verifyUser: undefined });
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, session)).body.error).toBe('sign-in-off');
  });
});

describe('forget me', () => {
  it('removes the player from every board, frees the name, and deletes the record', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-pick', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    h.clock.now = new Date('2027-01-05T09:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Ada' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), token: TOKEN_B, name: 'Bea' });

    expect((await h.call('POST', '/api/forget', { token: TOKEN_A })).body).toEqual({ forgotten: true, onBoard: true });
    for (const key of await h.kv.keys('board/')) {
      expect(JSON.stringify((await h.kv.get(key))?.value), key).not.toContain('"Ada"');
    }
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toMatchObject([{ name: 'Bea' }]);
    expect(await h.kv.get('name/ada')).toBeNull();
    expect((await h.call('POST', '/api/me', { token: TOKEN_A })).body).toEqual({ name: null, best: {} });
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A })).body).toEqual({ forgotten: false, onBoard: false });
  });

  // The follow-ups review, round 2, AM.54: a score that crossed the day's cleanup left an entry and its name with no record.
  it('takes an entry and its name off the boards even when the player has no record', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    await h.kv.delete(`player/${await sha256Hex(`player:${TOKEN_A}`)}`);
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A })).body).toEqual({ forgotten: true, onBoard: true });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
    // Nothing at all: nothing to say.
    expect((await h.call('POST', '/api/forget', { token: TOKEN_B })).body).toEqual({ forgotten: false, onBoard: false });
  });

  it('ends the game on screen when its runId comes along, and only the player’s own', async () => {
    const h = harness();
    const mine = (await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A })).body.runId as string;
    const theirs = (await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_B })).body.runId as string;
    await h.call('POST', '/api/forget', { token: TOKEN_A, runId: theirs });
    expect((await h.call('POST', '/api/runs/give-up', { runId: theirs })).status).toBe(200);
    await h.call('POST', '/api/forget', { token: TOKEN_A, runId: mine });
    expect((await h.call('POST', '/api/runs/give-up', { runId: mine })).body.error).toBe('run-not-found');
    // Nothing brings the record back.
    expect(await h.kv.keys(`seen/${await sha256Hex(`player:${TOKEN_A}`)}/`)).toEqual([]);
  });

  it('sends back the board asked for, read from the store (AM.7)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), name: 'Ada', token: TOKEN_A });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), name: 'Bea', token: TOKEN_B });
    const r = await h.call('POST', '/api/forget', { token: TOKEN_A, mode: 'sayings-type', period: 'week' });
    expect(r.body).toEqual({ forgotten: true, onBoard: true, board: [{ rank: 1, name: 'Bea', best: 1 }] });
  });

  it('says when this browser had no name on the board, though it had a record of sentences shown (AM.11)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A }); // the phone
    await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_B }); // the laptop, one game
    expect((await h.call('POST', '/api/forget', { token: TOKEN_B })).body).toEqual({ forgotten: true, onBoard: false });
  });

  it('needs a token', async () => {
    expect((await harness().call('POST', '/api/forget', {})).body.error).toBe('bad-token');
  });
});

describe('my data', () => {
  it('gives everything stored for the player, and changes nothing (AM.14)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), token: TOKEN_A, name: 'Ada' });
    const before = await h.kv.keys('');
    const r = await h.call('POST', '/api/mine', { token: TOKEN_A });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      name: 'Ada',
      best: { 'sayings-type': 2 },
      createdAt: '2026-12-21T12:00:00.000Z',
      updatedAt: '2026-12-21T12:00:00.000Z',
      playedAt: '2026-12-21T12:00:00.000Z',
      nameTakenAt: '2026-12-21T12:00:00.000Z',
      shown: { 'sayings-type': ['s1', 's2', 's3'] },
      shownAt: { 'sayings-type': '2026-12-21T12:00:00.000Z' },
      entries: [
        { mode: 'sayings-type', period: 'all', name: 'Ada', best: 2, at: '2026-12-21T12:00:00.000Z', rank: 1 },
        { mode: 'sayings-type', period: 'week', week: '2026-W52', name: 'Ada', best: 2, at: '2026-12-21T12:00:00.000Z', rank: 1 },
      ],
      movedAt: null,
    });
    expect(await h.kv.keys('')).toEqual(before);
    expect((await h.call('POST', '/api/mine', { token: TOKEN_B })).body).toEqual({ name: null, best: {}, createdAt: null, updatedAt: null, playedAt: null, nameTakenAt: null, shown: {}, shownAt: {}, entries: [], movedAt: null });
  });

  it('does not merge a device into the account, as /api/me does', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), token: TOKEN_A, name: 'Ada' });
    await h.call('POST', '/api/mine', { token: TOKEN_A }, { authorization: 'Bearer good.session.token' });
    expect(await h.kv.get(`player/${await sha256Hex(`player:${TOKEN_A}`)}`)).not.toBeNull();
  });
});

describe('boards', () => {
  it('needs a mode, and defaults to all time', async () => {
    const h = harness();
    expect((await h.call('GET', '/api/board')).body.error).toBe('bad-mode');
    expect((await h.call('GET', '/api/board?mode=texts-type&period=year')).body).toEqual({ mode: 'texts-type', period: 'all', entries: [] });
  });
});

describe('sign-in review, round 1: the note of moved records (AM.39)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const device = () => sha256Hex(`player:${TOKEN_A}`);
  const account = () => sha256Hex(`user:${USER_ID}`);
  const mess = (r: { body: Record<string, unknown> }) => (r.body.puzzle as { mess: string }).mess;

  it('the review’s probe: a signed-out Forget me, then a right answer in the other tab, leaves the account’s record alone', async () => {
    const h = harness();
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD); // the device's record moves to the account, and the note is left
    const before = (await h.kv.get(`seen/${await account()}/sayings-type`))?.value;
    h.clock.now = new Date('2026-12-21T12:05:00Z');
    const st = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // later, signed out, the same code
    expect(st.body.asAccount).toBe(false);
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A })).body).toMatchObject({ forgotten: true, onBoard: false });
    expect(await h.kv.keys('moved/')).toEqual([]);
    await h.call('POST', '/api/runs/guess', { runId: st.body.runId, guess: answerOf(mess(st)) });
    expect((await h.kv.get(`seen/${await account()}/sayings-type`))?.value).toEqual(before);
    expect(await h.kv.keys(`seen/${await device()}/`)).toEqual([]);
  });

  it('a note older than the game is not followed, even where it is still kept', async () => {
    const h = harness();
    await h.kv.create(`moved/${await device()}`, { v: 1, to: await account(), at: '2026-12-21T11:00:00.000Z' });
    await h.kv.create(`seen/${await account()}/sayings-type`, { v: 1, ids: ['s3'] });
    const st = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // 12:00, after the note
    await h.kv.delete(`seen/${await device()}/sayings-type`);
    await h.call('POST', '/api/runs/guess', { runId: st.body.runId, guess: answerOf(mess(st)) });
    expect((await h.kv.get(`seen/${await account()}/sayings-type`))?.value).toEqual({ v: 1, ids: ['s3'] });
  });

  it('a note with no date, as written before this fix, is not followed', async () => {
    const h = harness();
    const st = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    await h.kv.create(`seen/${await account()}/sayings-type`, { v: 1, ids: ['s3'] });
    await h.kv.delete(`seen/${await device()}/sayings-type`);
    await h.kv.create(`moved/${await device()}`, { v: 1, to: await account() });
    await h.call('POST', '/api/runs/guess', { runId: st.body.runId, guess: answerOf(mess(st)) });
    expect((await h.kv.get(`seen/${await account()}/sayings-type`))?.value).toEqual({ v: 1, ids: ['s3'] });
  });

  it('a second merge into the same account dates the note afresh, so a game begun between the two follows it', async () => {
    const h = harness();
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD); // 12:00
    h.clock.now = new Date('2026-12-21T13:00:00Z');
    const st = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }); // signed out at 13:00
    h.clock.now = new Date('2026-12-21T13:05:00Z');
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD); // signed in again in another tab
    expect((await h.kv.get(`moved/${await device()}`))?.value).toEqual({ v: 1, to: await account(), at: '2026-12-21T13:05:00.000Z' });
    const r = await h.call('POST', '/api/runs/guess', { runId: st.body.runId, guess: answerOf(mess(st)) });
    const next = TEST_PUZZLES.find((p) => p.mess === (r.body.next as { mess: string }).mess)!.id;
    expect(((await h.kv.get(`seen/${await account()}/sayings-type`))?.value as { ids: string[] }).ids).toContain(next);
  });

  it('Forget me removes the note signed out, and signed in from this browser', async () => {
    for (const headers of [{}, GOOD]) {
      const h = harness();
      await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
      await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
      expect(await h.kv.keys('moved/')).toHaveLength(1);
      await h.call('POST', '/api/forget', { token: TOKEN_A }, headers);
      expect(await h.kv.keys('moved/')).toEqual([]);
    }
  });

  it('Download my data says when this browser’s records moved, signed out or in', async () => {
    const h = harness();
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
    expect((await h.call('POST', '/api/mine', { token: TOKEN_A })).body.movedAt).toBe('2026-12-21T12:00:00.000Z');
    expect((await h.call('POST', '/api/mine', { token: TOKEN_A }, GOOD)).body.movedAt).toBe('2026-12-21T12:00:00.000Z');
    expect((await h.call('POST', '/api/mine', { token: TOKEN_B }, GOOD)).body.movedAt).toBeNull();
    expect((await h.call('POST', '/api/mine', {}, GOOD)).body.movedAt).toBeNull();
  });
});

describe('sign-in review, round 1: who a start counts under (AM.40)', () => {
  it('says whether the run counts under the account', async () => {
    const h = harness();
    expect((await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A })).body.asAccount).toBe(false);
    expect((await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }, { authorization: 'Bearer good.session.token' })).body.asAccount).toBe(true);
    // The sign-in could not be checked: the run is the device's, and the page must keep its code.
    expect((await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }, { authorization: 'Bearer down.session.token' })).body.asAccount).toBe(false);
  });
});

describe('sign-in review, round 1: Delete my account judged on the function’s clock (AM.44)', () => {
  const bearer = (minutesAgo: number) => ({ authorization: `Bearer ${sessionSignedIn(minutesAgo)}` });

  async function onBoard(h: ReturnType<typeof harness>) {
    const runId = await finishedRun(h, 1);
    expect((await h.call('POST', '/api/scores', { runId, token: TOKEN_A, name: 'Ada' }, bearer(1))).status).toBe(200);
  }

  it.each([
    [1, 200],
    [13.9, 200],
    [14.1, 403],
    [15, 403],
    [60 * 24, 403],
  ])('a sign-in %s minutes old by the function’s clock: %s', async (minutes, status) => {
    const h = harness();
    await onBoard(h);
    const r = await h.call('POST', '/api/forget', { token: TOKEN_A, deleting: true }, bearer(minutes));
    expect(r.status).toBe(status);
    const board = (await h.call('GET', '/api/board?mode=sayings-type')).body.entries as unknown[];
    if (status === 200) {
      expect(r.body).toMatchObject({ forgotten: true, onBoard: true });
      expect(board).toEqual([]);
    } else {
      expect(r.body).toEqual({ error: 'reauth', message: SIGN_IN_AGAIN_FIRST });
      // Nothing was touched.
      expect(board).toHaveLength(1);
      expect(await h.kv.get('name/ada')).not.toBeNull();
    }
  });

  it('ends no game when it refuses', async () => {
    const h = harness();
    const runId = (await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A }, bearer(1))).body.runId as string;
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A, runId, deleting: true }, bearer(20))).status).toBe(403);
    expect((await h.call('POST', '/api/runs/give-up', { runId })).status).toBe(200);
  });

  it('refuses a sign-in whose time cannot be read', async () => {
    const h = harness();
    await onBoard(h);
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A, deleting: true }, { authorization: 'Bearer good.session.token' })).body.error).toBe('reauth');
  });

  it('uses the function’s clock, not one the browser could send', async () => {
    const h = harness();
    await onBoard(h);
    h.clock.now = new Date(h.clock.now.getTime() + GAME_DATA_WINDOW_MS);
    // Signed in 1 minute before the harness's start, which the function's clock now puts 15 minutes ago.
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A, deleting: true, now: Date.parse('2026-12-21T12:00:00Z') }, bearer(1))).status).toBe(403);
  });

  it('holds 14 minutes, one inside the platform’s 15', () => {
    expect(GAME_DATA_WINDOW_MS).toBe(15 * 60_000 - 60_000);
  });

  it('leaves Forget me itself as it was: no age needed without `deleting`, and none signed out', async () => {
    const h = harness();
    await onBoard(h);
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A }, bearer(60))).body).toMatchObject({ forgotten: true, onBoard: true });
    const g = harness();
    await g.call('POST', '/api/scores', { runId: await finishedRun(g, 1), token: TOKEN_A, name: 'Ada' });
    expect((await g.call('POST', '/api/forget', { token: TOKEN_A, deleting: true })).body).toMatchObject({ forgotten: true, onBoard: true });
  });
});

describe('records of sentences shown carry when they were last written (AM.13)', () => {
  it('a start and a right answer date the record afresh; a merge keeps the later of the two times (AM.52)', async () => {
    const h = harness();
    const device = await sha256Hex(`player:${TOKEN_A}`);
    const st = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    expect((await h.kv.get(`seen/${device}/sayings-type`))?.value).toMatchObject({ at: '2026-12-21T12:00:00.000Z' });
    h.clock.now = new Date('2026-12-21T12:30:00Z');
    await h.call('POST', '/api/runs/guess', { runId: st.body.runId, guess: answerOf((st.body.puzzle as { mess: string }).mess) });
    expect((await h.kv.get(`seen/${device}/sayings-type`))?.value).toMatchObject({ at: '2026-12-21T12:30:00.000Z' });
    h.clock.now = new Date('2026-12-21T13:00:00Z');
    await h.call('POST', '/api/me', { token: TOKEN_A }, { authorization: 'Bearer good.session.token' });
    expect((await h.kv.get(`seen/${await sha256Hex(`user:${USER_ID}`)}/sayings-type`))?.value).toMatchObject({ at: '2026-12-21T12:30:00.000Z' });
  });
});

describe('12 months after the last game, through the real API (AM.13, AM.52, AM.53, AM.57)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const boardNames = async (h: ReturnType<typeof harness>) => ((await h.call('GET', '/api/board?mode=sayings-type')).body.entries as { name: string }[]).map((e) => e.name);

  it('a game and a name on the board are all gone at the first morning run 12 months and a day later, and the name is free', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    const later = new Date('2027-12-22T03:10:00Z');
    await cleanup(h.kv, later);
    h.clock.now = later;
    expect(await boardNames(h)).toEqual([]);
    expect(await h.kv.keys('player/')).toEqual([]);
    expect(await h.kv.keys('seen/')).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), name: 'Ada', token: TOKEN_B })).status).toBe(200);
  });

  it('a game played since keeps everything, and a start alone counts as play', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    h.clock.now = new Date('2027-12-01T12:00:00Z');
    await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A });
    await cleanup(h.kv, new Date('2027-12-22T03:10:00Z'));
    expect(await boardNames(h)).toEqual(['Ada']);
  });

  it('a sign-in alone does not restart the 12 months: the later of the browser’s and the account’s last game counts', async () => {
    const h = harness();
    h.clock.now = new Date('2026-01-10T12:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    h.clock.now = new Date('2026-12-10T12:00:00Z');
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD)).body).toMatchObject({ name: 'Ada' });
    const account = await sha256Hex(`user:${USER_ID}`);
    expect((await h.kv.get(`player/${account}`))?.value).toMatchObject({ updatedAt: '2026-12-10T12:00:00.000Z', playedAt: '2026-01-10T12:00:00.000Z' });
    // The name the account keeps is reserved afresh, with the time of the merge (AM.60).
    expect((await h.kv.get('name/ada'))?.value).toEqual({ v: 1, player: account, at: '2026-12-10T12:00:00.000Z' });
    expect((await h.kv.get(`seen/${account}/sayings-type`))?.value).toMatchObject({ at: '2026-01-10T12:00:00.000Z' });
    await cleanup(h.kv, new Date('2027-01-11T03:10:00Z'));
    h.clock.now = new Date('2027-01-11T03:10:00Z');
    expect(await boardNames(h)).toEqual([]);
    expect(await h.kv.get(`player/${account}`)).toBeNull();
  });

  it('a score after a merge is the new last game', async () => {
    const h = harness();
    h.clock.now = new Date('2026-01-10T12:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    h.clock.now = new Date('2026-06-10T12:00:00Z');
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
    h.clock.now = new Date('2026-12-10T12:00:00Z');
    const runId = (await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A }, GOOD)).body.runId as string;
    await h.call('POST', '/api/runs/give-up', { runId });
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type', TOKEN_A), name: 'Ada', token: TOKEN_A }, GOOD)).status).toBe(200);
    expect((await h.kv.get(`player/${await sha256Hex(`user:${USER_ID}`)}`))?.value).toMatchObject({ playedAt: '2026-12-10T12:00:00.000Z' });
  });

  it('a name reserved by an id that holds nothing any more is free to take (AM.53)', async () => {
    const h = harness();
    await h.kv.create('name/ada', { v: 1, player: 'nobody-holds-this' });
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A })).status).toBe(200);
    expect(((await h.kv.get('name/ada'))?.value as { player: string }).player).toBe(await sha256Hex(`player:${TOKEN_A}`));
    // One that still holds something keeps it.
    await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_B });
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type', TOKEN_B), name: 'Ada', token: TOKEN_B })).body.error).toBe('name-taken');
  });

  it('Download my data gives when each game was last played (AM.51)', async () => {
    const h = harness();
    await finishedRun(h, 1);
    h.clock.now = new Date('2026-12-21T13:00:00Z');
    await finishedRun(h, 1, 'texts-type');
    expect((await h.call('POST', '/api/mine', { token: TOKEN_A })).body.shownAt).toEqual({ 'sayings-type': '2026-12-21T12:00:00.000Z', 'texts-type': '2026-12-21T13:00:00.000Z' });
  });
});

describe('the follow-ups review, round 3 (AM.58, AM.60, AM.61, AM.62)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const account = () => sha256Hex(`user:${USER_ID}`);
  const device = (t: string) => sha256Hex(`player:${t}`);

  it('Download my data gives when the last game went on the board, which a sign-in does not move (AM.58)', async () => {
    const h = harness();
    h.clock.now = new Date('2026-01-10T12:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    h.clock.now = new Date('2026-03-06T20:30:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type'), name: 'Ada', token: TOKEN_A });
    h.clock.now = new Date('2026-12-10T12:00:00Z');
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
    const mine = (await h.call('POST', '/api/mine', { token: TOKEN_A }, GOOD)).body;
    expect(mine).toMatchObject({ updatedAt: '2026-12-10T12:00:00.000Z', playedAt: '2026-03-06T20:30:00.000Z' });
  });

  it('Download my data finds an entry that outlived its record (AM.58)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    await h.kv.delete(`player/${await device(TOKEN_A)}`);
    const mine = (await h.call('POST', '/api/mine', { token: TOKEN_A })).body;
    expect(mine.entries).toMatchObject([{ mode: 'sayings-type', period: 'all', name: 'Ada' }, { period: 'week', name: 'Ada' }]);
  });

  it('a reservation made in the last two days is kept while its holder has nothing else stored yet (AM.60)', async () => {
    const h = harness();
    await h.kv.create('name/ada', { v: 1, player: 'between-name-and-record', at: '2026-12-21T11:59:00.000Z' });
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A })).body.error).toBe('name-taken');
    // Older than two days, still with nothing: free.
    h.clock.now = new Date('2026-12-23T12:00:00Z');
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A })).status).toBe(200);
    expect((await h.kv.get('name/ada'))?.value).toMatchObject({ player: await device(TOKEN_A), at: '2026-12-23T12:00:00.000Z' });
  });

  it('a holder with only a record of sentences shown keeps an old reservation (AM.60, AM.62)', async () => {
    const h = harness();
    await h.kv.create('name/ada', { v: 1, player: 'plays-but-no-record', at: '2026-01-01T00:00:00.000Z' });
    await h.kv.create('seen/plays-but-no-record/texts-pick', { v: 1, ids: ['t2'], at: '2026-12-01T00:00:00.000Z' });
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A })).body.error).toBe('name-taken');
  });

  it('a merge keeps the later last game, whichever side it was on, for the record and the records of sentences (AM.62)', async () => {
    for (const browserLater of [true, false]) {
      const h = harness();
      const early = new Date('2026-03-01T12:00:00Z');
      const late = new Date('2026-06-01T12:00:00Z');
      // The account, from another browser.
      h.clock.now = browserLater ? early : late;
      const run = (await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_B }, GOOD)).body;
      await h.call('POST', '/api/runs/guess', { runId: run.runId, guess: answerOf((run.puzzle as { mess: string }).mess) });
      await h.call('POST', '/api/runs/give-up', { runId: run.runId });
      await h.call('POST', '/api/scores', { runId: run.runId, name: 'Acc', token: TOKEN_B }, GOOD);
      // This browser, signed out.
      h.clock.now = browserLater ? late : early;
      await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Dev', token: TOKEN_A });
      h.clock.now = new Date('2026-12-10T12:00:00Z');
      await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
      const later = late.toISOString();
      expect((await h.kv.get(`player/${await account()}`))?.value, String(browserLater)).toMatchObject({ playedAt: later });
      expect((await h.kv.get(`seen/${await account()}/sayings-type`))?.value, String(browserLater)).toMatchObject({ at: later });
    }
  });

  it('Forget me reads the kept boards together, not one after another (AM.61)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    const real = h.kv;
    let inFlight = 0;
    let most = 0;
    h.deps.kv = {
      ...real,
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
      get: async (k) => {
        if (!k.startsWith('board/')) return real.get(k);
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
        return real.get(k);
      },
    };
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A })).body).toMatchObject({ forgotten: true, onBoard: true });
    expect(most).toBeGreaterThanOrEqual(16);
  });
});

describe('the follow-ups review, round 4 (AM.63, AM.64, AM.66, AM.67)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const device = (t: string) => sha256Hex(`player:${t}`);
  const allTime = async (h: ReturnType<typeof harness>) => ((await h.kv.get('board/sayings-type/all'))?.value as { entries: { player: string; name: string }[] } | undefined)?.entries ?? [];

  /** A store that records the order of its writes and deletes, and can run something inside one call. */
  function watched(h: ReturnType<typeof harness>, hook?: (op: string, key: string) => Promise<void>) {
    const real = h.kv;
    const ops: string[] = [];
    h.deps.kv = {
      get: async (k) => (await hook?.('get', k), real.get(k)),
      create: async (k, v) => (await hook?.('create', k), ops.push(`write ${k}`), real.create(k, v)),
      replace: async (k, v, e) => (await hook?.('replace', k), ops.push(`write ${k}`), real.replace(k, v, e)),
      delete: async (k) => (await hook?.('delete', k), ops.push(`delete ${k}`), real.delete(k)),
      keys: (p) => real.keys(p),
    };
    return ops;
  }

  it('Download my data gives when the name was taken, after a rename and after a sign-in (AM.63)', async () => {
    const h = harness();
    h.clock.now = new Date('2026-12-01T12:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Bob', token: TOKEN_A });
    h.clock.now = new Date('2026-12-05T18:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type'), name: 'Ada', token: TOKEN_A });
    expect((await h.call('POST', '/api/mine', { token: TOKEN_A })).body.nameTakenAt).toBe('2026-12-05T18:00:00.000Z');
    h.clock.now = new Date('2026-12-10T12:00:00Z');
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
    h.clock.now = new Date('2026-12-20T12:00:00Z');
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), name: 'Ada', token: TOKEN_B }, GOOD);
    await cleanup(h.kv, new Date('2026-12-21T12:10:00Z'));
    h.clock.now = new Date('2026-12-21T12:30:00Z');
    const mine = (await h.call('POST', '/api/mine', { token: TOKEN_A }, GOOD)).body;
    expect(mine.movedAt).toBeNull();
    expect(mine.nameTakenAt).toBe('2026-12-10T12:00:00.000Z');
  });

  it('a score that a Forget me in another tab crosses takes off what it just wrote, name and all (AM.73, AM.64)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    let armed = true;
    let forgot: Record<string, unknown> = {};
    watched(h, async (op, key) => {
      // Forget me runs inside the score, after its record is written and before its board write.
      if (armed && op === 'get' && key === 'board/sayings-type/all') {
        armed = false;
        forgot = (await h.call('POST', '/api/forget', { token: TOKEN_A })).body;
      }
    });
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    expect(forgot).toMatchObject({ forgotten: true, onBoard: true });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('forgotten');
    h.deps.kv = h.kv;
    const id = await device(TOKEN_A);
    expect(await h.kv.get(`player/${id}`)).toBeNull();
    expect(await allTime(h)).toEqual([]);
    expect(((await h.kv.get(`board/sayings-type/week/${isoWeek(h.clock.now)}`))?.value as { entries: unknown[] } | undefined)?.entries ?? []).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
  });

  it('an entry left by a Forget me that deletes the record after the score read it again goes at the run 12 months on, and its name is free (AM.64)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1);
    const id = await device(TOKEN_A);
    let armed = true;
    let forgetting: Promise<unknown> = Promise.resolve();
    let reached: () => void = () => {};
    const atDelete = new Promise<void>((r) => (reached = r));
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => (open = r));
    watched(h, async (op, key) => {
      // Forget me starts inside the score's board write, and its last step, the record's delete, waits until the score has answered.
      if (armed && op === 'get' && key === 'board/sayings-type/all') {
        armed = false;
        forgetting = h.call('POST', '/api/forget', { token: TOKEN_A });
        await atDelete;
      }
      if (op === 'delete' && key === `player/${id}`) {
        reached();
        await gate;
      }
    });
    expect((await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A })).status).toBe(200);
    open();
    expect(((await forgetting) as { body: unknown }).body).toMatchObject({ forgotten: true });
    h.deps.kv = h.kv;
    expect(await h.kv.get(`player/${id}`)).toBeNull();
    expect((await allTime(h)).map((e) => e.player)).toEqual([id]);
    // A year and a day later, the morning run removes it.
    const done = await cleanup(h.kv, new Date('2027-12-22T03:10:00Z'));
    expect(done.players).toBe(1);
    expect(await allTime(h)).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
  });

  it('keeps a stranded entry set within the 12 months, even with nothing behind it (AM.64)', async () => {
    const h = harness();
    await h.kv.create('board/sayings-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 2, at: '2027-11-01T00:00:00.000Z' }] });
    expect((await cleanup(h.kv, new Date('2027-12-22T03:10:00Z'))).players).toBe(0);
    expect(await allTime(h)).toHaveLength(1);
  });

  it('Forget me has freed the name by the time it answers, on a store that takes time (AM.67)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    const real = h.kv;
    const wait = () => new Promise((r) => setTimeout(r, 2));
    h.deps.kv = {
      get: async (k) => (await wait(), real.get(k)),
      create: async (k, v) => (await wait(), real.create(k, v)),
      replace: async (k, v, e) => (await wait(), real.replace(k, v, e)),
      delete: async (k) => (await wait(), real.delete(k)),
      keys: (p) => real.keys(p),
    };
    await h.call('POST', '/api/forget', { token: TOKEN_A });
    expect(await real.get('name/ada')).toBeNull();
  });

  it('keeps a stranded entry whose id still has a recent record of sentences (AM.64)', async () => {
    const h = harness();
    await h.kv.create('board/sayings-type/all', { v: 1, entries: [{ player: 'x', name: 'Xa', best: 2, at: '2026-01-01T00:00:00.000Z' }] });
    await h.kv.create('seen/x/texts-type', { v: 1, ids: ['t1'], at: '2027-12-01T00:00:00.000Z' });
    expect((await cleanup(h.kv, new Date('2027-12-22T03:10:00Z'))).players).toBe(0);
    expect(await allTime(h)).toHaveLength(1);
  });

  it('frees a name once, whatever its spellings on the boards, so another’s reservation taken in between stays (AM.66)', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    // A case-only rename left "ADA" on a kept weekly board; the record says "Ada".
    await h.kv.create(`player/${id}`, { v: 1, name: 'Ada', best: { 'sayings-type': 1 }, createdAt: 'x', updatedAt: 'x' });
    await h.kv.create('name/ada', { v: 1, player: id });
    await h.kv.create('board/sayings-type/week/2026-W51', { v: 1, entries: [{ player: id, name: 'ADA', best: 1, at: '2026-12-14T00:00:00.000Z' }] });
    let taken: Promise<unknown> | null = null;
    const real = h.kv;
    h.deps.kv = {
      get: (k) => real.get(k),
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      keys: (p) => real.keys(p),
      // Someone takes the name the moment it is freed; any later delete of it comes after that.
      delete: async (k) => {
        if (k !== 'name/ada') return real.delete(k);
        if (taken) {
          await taken;
          return real.delete(k);
        }
        taken = (async () => {
          await real.delete(k);
          await real.create('name/ada', { v: 1, player: 'someone-else' });
        })();
        return taken as Promise<void>;
      },
    };
    await h.call('POST', '/api/forget', { token: TOKEN_A });
    expect(((await h.kv.get('name/ada'))?.value as { player: string } | undefined)?.player).toBe('someone-else');
  });

  it('Forget me frees no name before the last board write, and a failure part-way leaves the record and the name (AM.67)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    const ops = watched(h);
    await h.call('POST', '/api/forget', { token: TOKEN_A });
    const lastBoard = ops.map((o) => o.startsWith('write board/')).lastIndexOf(true);
    const firstName = ops.findIndex((o) => o.startsWith('delete name/'));
    expect(lastBoard).toBeGreaterThanOrEqual(0);
    expect(firstName).toBeGreaterThan(lastBoard);
    // The name is freed before the record goes, and the record goes last.
    expect(firstName).toBeLessThan(ops.findIndex((o) => o.startsWith('delete player/')));

    const g = harness();
    await g.call('POST', '/api/scores', { runId: await finishedRun(g, 1), name: 'Ada', token: TOKEN_A });
    watched(g, async (op, key) => {
      if (op === 'delete' && key.startsWith('seen/')) throw new Error('store down');
    });
    expect((await g.call('POST', '/api/forget', { token: TOKEN_A })).status).toBe(503);
    expect(await g.kv.get(`player/${await device(TOKEN_A)}`)).not.toBeNull();
    expect(await g.kv.get('name/ada')).not.toBeNull();
  });

  it('a reservation 47 hours old is kept, one 49 hours old with nothing behind it is free (AM.67)', async () => {
    for (const [hours, free] of [
      [47, false],
      [49, true],
    ] as const) {
      const h = harness();
      await h.kv.create('name/ada', { v: 1, player: 'nothing-behind', at: new Date(h.clock.now.getTime() - hours * 3_600_000).toISOString() });
      const r = await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
      expect(r.status === 200, `${hours} hours`).toBe(free);
    }
  });

  it('does not take a reservation that changed after it was read (AM.67)', async () => {
    const h = harness();
    await h.kv.create('name/ada', { v: 1, player: 'nothing-behind' });
    let raced = false;
    watched(h, async (op, key) => {
      // The holder comes back (a claim of its own) while the reservation is being judged.
      if (op === 'get' && key === 'player/nothing-behind' && !raced) {
        raced = true;
        const cur = await h.kv.get('name/ada');
        await h.kv.replace('name/ada', { v: 1, player: 'nothing-behind', at: '2026-12-21T12:00:00.000Z' }, cur!.etag);
      }
    });
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A })).body.error).toBe('name-taken');
  });
});

describe('the follow-ups after #6: the stranded sweep and my data (AM.68, AM.71)', () => {
  const device = (t: string) => sha256Hex(`player:${t}`);

  it('a stranded id that scores while the morning run reads it keeps its new record, entry and name (AM.68)', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    // A Forget me that crossed a score left this entry with no record, 18 months ago.
    await h.kv.create('board/sayings-type/all', { v: 1, entries: [{ player: id, name: 'Ada', best: 2, at: '2026-06-01T00:00:00.000Z' }] });
    h.clock.now = new Date('2027-12-22T03:05:00Z');
    const runId = await finishedRun(h, 1, 'texts-type');
    // As if the run read this before the game began.
    await h.kv.delete(`seen/${id}/texts-type`);
    const real = h.kv;
    let armed = true;
    let scored = 0;
    const racing: KV = {
      get: async (k) => {
        const hit = await real.get(k);
        // The score lands after the run's first read of the id and before it would go.
        if (armed && k === `seen/${id}/texts-type`) {
          armed = false;
          scored = (await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A })).status;
        }
        return hit;
      },
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    const done = await cleanup(racing, new Date('2027-12-22T03:10:00Z'));
    expect(scored).toBe(200);
    expect(done.players).toBe(0);
    expect(await real.get(`player/${id}`)).not.toBeNull();
    expect(((await real.get('name/ada'))?.value as { player: string }).player).toBe(id);
    expect(((await real.get('board/texts-type/all'))?.value as { entries: { player: string }[] }).entries.map((e) => e.player)).toEqual([id]);
  });

  it('a stranded id that starts a game while the morning run reads it is kept (AM.68)', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    await h.kv.create('board/sayings-type/all', { v: 1, entries: [{ player: id, name: 'Ada', best: 2, at: '2026-06-01T00:00:00.000Z' }] });
    h.clock.now = new Date('2027-12-22T03:05:00Z');
    const real = h.kv;
    let armed = true;
    let started = 0;
    const racing: KV = {
      get: async (k) => {
        const hit = await real.get(k);
        // A start, with no score yet, between the run's first read of the id and the second.
        if (armed && k === `seen/${id}/texts-type`) {
          armed = false;
          started = (await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A })).status;
        }
        return hit;
      },
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    const done = await cleanup(racing, new Date('2027-12-22T03:10:00Z'));
    expect(started).toBe(201);
    expect(await real.get(`player/${id}`)).toBeNull();
    expect(done.players).toBe(0);
    expect(((await real.get('board/sayings-type/all'))?.value as { entries: unknown[] }).entries).toHaveLength(1);
  });

  it('Download my data gives no time for a name whose reservation someone else now holds (AM.71)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    // A Forget me that failed at the record's delete, then someone else took the name.
    const slot = await h.kv.get('name/ada');
    await h.kv.replace('name/ada', { v: 1, player: 'someone-else', at: '2026-12-21T13:00:00.000Z' }, slot!.etag);
    const mine = (await h.call('POST', '/api/mine', { token: TOKEN_A })).body;
    expect(mine.name).toBe('Ada');
    expect(mine.nameTakenAt).toBeNull();
  });
});

describe('round 3 of #7: a score that crosses a sign-in in another tab (AM.77)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const device = (t: string) => sha256Hex(`player:${t}`);
  const entries = async (h: ReturnType<typeof harness>, key: string) => ((await h.kv.get(key))?.value as { entries: { player: string; name: string; best: number }[] } | undefined)?.entries ?? [];

  /** The score's store, with `hook` run inside the first call it matches; the hook's own calls pass straight through. */
  function crossing(h: ReturnType<typeof harness>, match: (op: string, key: string) => boolean, hook: () => Promise<void>) {
    const real = h.kv;
    let armed = true;
    const at = async (op: string, key: string) => {
      if (armed && match(op, key)) {
        armed = false;
        await hook();
      }
    };
    h.deps.kv = {
      get: async (k) => (await at('get', k), real.get(k)),
      create: async (k, v) => (await at('create', k), real.create(k, v)),
      replace: async (k, v, e) => (await at('replace', k), real.replace(k, v, e)),
      delete: async (k) => (await at('delete', k), real.delete(k)),
      keys: (p) => real.keys(p),
    };
  }

  it('follows the records to the account when the sign-in lands between the record and the board writes', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    const signIn = () => h.call('POST', '/api/me', { token: TOKEN_A }, GOOD).then(() => undefined);
    crossing(h, (op, key) => op === 'get' && key === 'board/sayings-type/all', signIn);
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    h.deps.kv = h.kv;
    const account = await sha256Hex(`user:${USER_ID}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'Ada', streak: 2, best: 2, rank: 1, weekRank: 1 });
    expect(await entries(h, 'board/sayings-type/all')).toEqual([expect.objectContaining({ player: account, name: 'Ada', best: 2 })]);
    expect(await entries(h, `board/sayings-type/week/${isoWeek(h.clock.now)}`)).toEqual([expect.objectContaining({ player: account, name: 'Ada', best: 2 })]);
    expect(((await h.kv.get(`player/${account}`))?.value as { best: Record<string, number> }).best['sayings-type']).toBe(2);
    expect(((await h.kv.get('name/ada'))?.value as { player: string }).player).toBe(account);
  });

  it('shows the account’s own name on the entry it follows, when the account had one', async () => {
    const h = harness();
    const account = await sha256Hex(`user:${USER_ID}`);
    await h.kv.create(`player/${account}`, { v: 1, name: 'Acc', best: { 'texts-type': 1 }, createdAt: 'x', updatedAt: 'x' });
    await h.kv.create('name/acc', { v: 1, player: account, at: 'x' });
    const runId = await finishedRun(h, 2);
    crossing(h, (op, key) => op === 'get' && key === 'board/sayings-type/all', () => h.call('POST', '/api/me', { token: TOKEN_A }, GOOD).then(() => undefined));
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    h.deps.kv = h.kv;
    expect(r.status).toBe(200);
    expect(r.body.name).toBe('Acc');
    expect(await entries(h, 'board/sayings-type/all')).toEqual([expect.objectContaining({ player: account, name: 'Acc', best: 2 })]);
  });

  it('answers 200 with the account’s place when the sign-in lands after the board writes', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    const id = await device(TOKEN_A);
    let reads = 0;
    // The score's third read of the browser's record is the one after its board writes.
    crossing(h, (op, key) => op === 'get' && key === `player/${id}` && ++reads === 3, () => h.call('POST', '/api/me', { token: TOKEN_A }, GOOD).then(() => undefined));
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    h.deps.kv = h.kv;
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'Ada', rank: 1 });
    expect((await entries(h, 'board/sayings-type/all')).map((e) => e.player)).toEqual([await sha256Hex(`user:${USER_ID}`)]);
  });

  it('does not follow a note from before the game began: the record is gone, so the score takes off what it wrote', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    const account = await sha256Hex(`user:${USER_ID}`);
    await h.kv.create(`player/${account}`, { v: 1, name: 'Acc', best: {}, createdAt: 'x', updatedAt: 'x' });
    await h.kv.create(`moved/${id}`, { v: 1, to: account, at: new Date(h.clock.now.getTime() - 60_000).toISOString() });
    const runId = await finishedRun(h, 1);
    // The record goes inside the score's board write, as the 12-month sweep or a Forget me would take it.
    crossing(h, (op, key) => op === 'get' && key === 'board/sayings-type/all', () => h.kv.delete(`player/${id}`));
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    h.deps.kv = h.kv;
    expect(r.status).toBe(409);
    expect(await entries(h, 'board/sayings-type/all')).toEqual([]);
  });

  it('does not follow a note to an account whose record is gone too', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    const runId = await finishedRun(h, 1);
    h.clock.now = new Date(h.clock.now.getTime() + 60_000);
    crossing(h, (op, key) => op === 'get' && key === 'board/sayings-type/all', async () => {
      await h.kv.delete(`player/${id}`);
      await h.kv.create(`moved/${id}`, { v: 1, to: 'gone-account', at: h.clock.now.toISOString() });
    });
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    h.deps.kv = h.kv;
    expect(r.status).toBe(409);
    expect(await entries(h, 'board/sayings-type/all')).toEqual([]);
  });
});

describe('after #7: the order of the moved note, and a deletion behind a followed score (AM.79, AM.80)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const device = (t: string) => sha256Hex(`player:${t}`);
  const account = () => sha256Hex(`user:${USER_ID}`);
  const entries = async (h: ReturnType<typeof harness>, key: string) => ((await h.kv.get(key))?.value as { entries: { player: string; name: string }[] } | undefined)?.entries ?? [];
  const opened = () => {
    let open: () => void = () => {};
    const done = new Promise<void>((r) => (open = r));
    return { open, done };
  };

  it('a score that finds the record gone while a sign-in finishes finds the note too, and follows it (AM.80)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    const id = await device(TOKEN_A);
    const real = h.kv;
    const deleted = opened();
    const gate = opened();
    let armed = true;
    let signIn: Promise<unknown> = Promise.resolve();
    h.deps.kv = {
      get: async (k) => {
        // The sign-in starts inside the score's board write, and the score goes on once the sign-in has deleted the browser's record.
        if (armed && k === 'board/sayings-type/all') {
          armed = false;
          signIn = h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
          await deleted.done;
        }
        return real.get(k);
      },
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: async (k) => {
        await real.delete(k);
        if (k === `player/${id}`) {
          deleted.open();
          await gate.done;
        }
      },
      keys: (p) => real.keys(p),
    };
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    gate.open();
    await signIn;
    h.deps.kv = real;
    expect(r.status).toBe(200);
    expect((await entries(h, 'board/sayings-type/all')).map((e) => e.player)).toEqual([await account()]);
  });

  it('does not follow a note written after the game began but before this score was sent (AM.80)', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    // The account has a record of its own, so only the note's time decides.
    await h.kv.create(`player/${await account()}`, { v: 1, name: 'Acc', best: { 'texts-type': 1 }, createdAt: 'x', updatedAt: 'x' });
    const start = await h.call('POST', '/api/runs', { mode: 'sayings-type', token: TOKEN_A });
    const runId = start.body.runId as string;
    await h.call('POST', '/api/runs/guess', { runId, guess: answerOf((start.body.puzzle as { mess: string }).mess) });
    // Signed in in the middle of the game (the note is written now), then out again; the game is finished and sent later.
    await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
    expect(await h.kv.get(`moved/${id}`)).not.toBeNull();
    h.clock.now = new Date(h.clock.now.getTime() + 60_000);
    await h.call('POST', '/api/runs/give-up', { runId });
    const real = h.kv;
    let armed = true;
    h.deps.kv = {
      // The record goes inside the score's board write, as a Forget me in another tab would take it.
      get: async (k) => {
        if (armed && k === 'board/sayings-type/all') {
          armed = false;
          await real.delete(`player/${id}`);
        }
        return real.get(k);
      },
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: (k) => real.delete(k),
      keys: (p) => real.keys(p),
    };
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    h.deps.kv = real;
    expect(r.status).toBe(409);
    expect(await entries(h, 'board/sayings-type/all')).toEqual([]);
  });

  it('Forget me deletes the moved note before the records (AM.80)', async () => {
    const h = harness();
    const id = await device(TOKEN_A);
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    await h.kv.create(`moved/${id}`, { v: 1, to: await account(), at: h.clock.now.toISOString() });
    const real = h.kv;
    const ops: string[] = [];
    h.deps.kv = { ...real, get: (k) => real.get(k), create: (k, v) => real.create(k, v), replace: (k, v, e) => real.replace(k, v, e), keys: (p) => real.keys(p), delete: (k) => (ops.push(k), real.delete(k)) };
    await h.call('POST', '/api/forget', { token: TOKEN_A });
    expect(ops.indexOf(`moved/${id}`)).toBeGreaterThanOrEqual(0);
    expect(ops.indexOf(`moved/${id}`)).toBeLessThan(ops.indexOf(`player/${id}`));
  });

  it('takes a followed entry off again when the account’s deletion deletes its record behind the move (AM.79)', async () => {
    const h = harness();
    const runId = await finishedRun(h, 2);
    const acc = await account();
    const real = h.kv;
    const who = new AsyncLocalStorage<string>();
    let phase: 'before' | 'signing-in' | 'signed-in' = 'before';
    let reads = 0;
    let deletion: Promise<{ status: number; body: Record<string, unknown> }> = Promise.resolve({ status: 0, body: {} });
    const atDelete = opened();
    const gate = opened();
    const recordGone = opened();
    h.deps.kv = {
      get: async (k) => {
        // P6: the sign-in lands inside the score's board write.
        if (phase === 'before' && k === 'board/sayings-type/all') {
          phase = 'signing-in';
          await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD);
          phase = 'signed-in';
        }
        if (phase === 'signed-in' && k === `player/${acc}` && who.getStore() !== 'deletion') {
          reads++;
          // The score's first read of the account: the deletion starts, and waits at its record's delete.
          if (reads === 1) {
            deletion = who.run('deletion', () => h.call('POST', '/api/forget', { confirm: 'DELETE' }, GOOD)) as typeof deletion;
            await atDelete.done;
          }
          // Its read after the move: the deletion deletes the record first.
          if (reads === 2) {
            gate.open();
            await recordGone.done;
          }
        }
        return real.get(k);
      },
      create: (k, v) => real.create(k, v),
      replace: (k, v, e) => real.replace(k, v, e),
      delete: async (k) => {
        if (k === `player/${acc}` && who.getStore() === 'deletion') {
          atDelete.open();
          await gate.done;
          await real.delete(k);
          recordGone.open();
          return;
        }
        return real.delete(k);
      },
      keys: (p) => real.keys(p),
    };
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_A });
    const d = await deletion;
    h.deps.kv = real;
    expect(reads).toBe(2);
    expect(d.body).toMatchObject({ forgotten: true });
    expect(r.status).toBe(409);
    expect(await real.get(`player/${acc}`)).toBeNull();
    expect(await entries(h, 'board/sayings-type/all')).toEqual([]);
    expect(await entries(h, `board/sayings-type/week/${isoWeek(h.clock.now)}`)).toEqual([]);
  });
});

describe('after #7: the note that an account is being deleted (AM.73, window 2)', () => {
  const GOOD = { authorization: 'Bearer good.session.token' };
  const PLATFORM = { confirm: 'DELETE' };
  const account = () => sha256Hex(`user:${USER_ID}`);
  const device = (t: string) => sha256Hex(`player:${t}`);
  const allTime = async (h: ReturnType<typeof harness>) => ((await h.kv.get('board/sayings-type/all'))?.value as { entries: { player: string }[] } | undefined)?.entries ?? [];

  it('a score sent after the game confirmed the deletion, before the sign-in is deleted, writes nothing under the account', async () => {
    const h = harness();
    const runId = await finishedRun(h, 1, 'sayings-type', TOKEN_B);
    expect((await h.call('POST', '/api/forget', PLATFORM, GOOD)).status).toBe(200);
    const r = await h.call('POST', '/api/scores', { runId, name: 'Ada', token: TOKEN_B }, GOOD);
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('account-deleted');
    expect(await h.kv.get(`player/${await account()}`)).toBeNull();
    expect(await allTime(h)).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
    // The platform's retry still goes through.
    expect((await h.call('POST', '/api/forget', PLATFORM, GOOD)).body).toMatchObject({ forgotten: false });
  });

  it('a sign-in in those minutes moves nothing to the account, and a start goes on under the browser', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), name: 'Ada', token: TOKEN_A });
    await h.call('POST', '/api/forget', PLATFORM, GOOD);
    expect((await h.call('POST', '/api/me', { token: TOKEN_A }, GOOD)).status).toBe(401);
    expect(await h.kv.get(`player/${await device(TOKEN_A)}`)).not.toBeNull();
    const start = await h.call('POST', '/api/runs', { mode: 'texts-type', token: TOKEN_A }, GOOD);
    expect(start.status).toBe(201);
    expect(start.body.asAccount).toBe(false);
    expect(await h.kv.keys(`seen/${await account()}/`)).toEqual([]);
  });

  it('holds for 15 minutes only, so a deletion that failed leaves the account usable again', async () => {
    const h = harness();
    await h.call('POST', '/api/forget', PLATFORM, GOOD);
    h.clock.now = new Date(h.clock.now.getTime() + 14 * 60_000);
    expect((await h.call('POST', '/api/me', {}, GOOD)).status).toBe(401);
    h.clock.now = new Date(h.clock.now.getTime() + 60_000);
    expect((await h.call('POST', '/api/me', {}, GOOD)).status).toBe(200);
  });

  it('is written by this game’s own Delete my account too, and not by Forget me', async () => {
    const h = harness();
    const key = `deleted/${await account()}`;
    await h.call('POST', '/api/forget', { token: TOKEN_A }, GOOD);
    await h.call('POST', '/api/forget', { token: TOKEN_A });
    expect(await h.kv.get(key)).toBeNull();
    // A sign-in too old for a deletion is refused before anything is written.
    await h.call('POST', '/api/forget', { token: TOKEN_A, deleting: true }, { authorization: `Bearer ${sessionSignedIn(20)}` });
    expect(await h.kv.get(key)).toBeNull();
    expect((await h.call('POST', '/api/forget', { token: TOKEN_A, deleting: true }, { authorization: `Bearer ${sessionSignedIn(1)}` })).status).toBe(200);
    expect(await h.kv.get(key)).not.toBeNull();
  });

  it('the hourly cleanup deletes a note once it no longer holds, or cannot be read, and keeps a younger one', async () => {
    const h = harness();
    const now = new Date('2026-12-23T12:10:00Z');
    await h.kv.create('deleted/old', { v: 1, at: '2026-12-23T11:54:00.000Z' });
    await h.kv.create('deleted/young', { v: 1, at: '2026-12-23T12:00:00.000Z' });
    await h.kv.create('deleted/unreadable', { v: 1 });
    await cleanup(h.kv, now);
    expect((await h.kv.keys('deleted/')).sort()).toEqual(['deleted/young']);
  });
});
