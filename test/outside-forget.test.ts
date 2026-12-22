/**
 * The HintWise platform's call when someone deletes their account from any
 * HintWise app (claude-built-apps platform/src/account/outside-apps.ts,
 * forgetOne, live since 22 December 2026): before it deletes anything, it
 * sends
 *
 *   POST https://autocomplete-mess.hintwise.org/api/forget
 *   Authorization: Bearer <the person's session>
 *   Content-Type: application/json, Accept: application/json
 *   { "confirm": "DELETE" }
 *
 * with no browser code, no redirect followed and 8 seconds to answer. It
 * goes on only on 200 with a JSON boolean `forgotten`; anything else and the
 * account is not deleted, and the person is asked to try again.
 *
 * Each case of the page's sentence about it is a test here, on the real
 * handler. The tests use only what main's code had before this pull request,
 * so they can be run against the deployed code too.
 */
import { describe, expect, it } from 'vitest';
import { AUTH_TIMEOUT_MS, supabaseUser } from '../netlify/functions/lib/auth';
import { sha256Hex } from '../netlify/functions/lib/ids';
import type { KV } from '../netlify/functions/lib/store';
import { finishedRun, harness, TOKEN_A, TOKEN_B, USER_ID, type Harness } from './helpers';

const SESSION = 'good.session.token';
/** The platform's request, as forgetOne sends it. */
const platformCall = (h: Harness, session = SESSION) =>
  h.call('POST', '/api/forget', { confirm: 'DELETE' }, { authorization: `Bearer ${session}`, accept: 'application/json' });
/** OUTSIDE_TIMEOUT_MS in outside-apps.ts. */
const PLATFORM_TIMEOUT_MS = 8_000;

const account = () => sha256Hex(`user:${USER_ID}`);
const browser = (token: string) => sha256Hex(`player:${token}`);
const names = async (h: Harness) => ((await h.call('GET', '/api/board?mode=sayings-type')).body.entries as { name: string }[]).map((e) => e.name);

/** Signed in: a game and a name under the account (the browser's code goes too, and its records join the account). */
async function accountOnBoard(h: Harness, name = 'Ada') {
  const runId = await finishedRun(h, 1, 'sayings-type', TOKEN_A);
  expect((await h.call('POST', '/api/scores', { runId, name, token: TOKEN_A }, { authorization: `Bearer ${SESSION}` })).status).toBe(200);
}

/** Signed out in another browser that never signed in: a name under that browser's code only. */
async function browserOnBoard(h: Harness, name = 'Bob') {
  const runId = await finishedRun(h, 1, 'sayings-type', TOKEN_B);
  expect((await h.call('POST', '/api/scores', { runId, name, token: TOKEN_B })).status).toBe(200);
}

describe('the platform’s call at an account deletion', () => {
  it('removes everything the game keeps for the account and answers 200 { forgotten: true }, as JSON, with no redirect', async () => {
    const h = harness();
    await accountOnBoard(h);
    const r = await platformCall(h);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/^application\/json/);
    expect(r.body.forgotten).toBe(true);
    expect(await names(h)).toEqual([]);
    const id = await account();
    expect(await h.kv.get(`player/${id}`)).toBeNull();
    expect(await h.kv.keys(`seen/${id}/`)).toEqual([]);
    expect(await h.kv.get('name/ada')).toBeNull();
  });

  it('answers 200 { forgotten: false } when nothing is stored, so a repeat is fine', async () => {
    const h = harness();
    await accountOnBoard(h);
    await platformCall(h);
    const again = await platformCall(h);
    expect([again.status, again.body.forgotten]).toEqual([200, false]);
    expect([(await platformCall(harness())).status, (await platformCall(harness())).body.forgotten]).toEqual([200, false]);
  });

  it('removes what a browser played before signing in there: its records moved to the account at sign-in', async () => {
    const h = harness();
    await browserOnBoard(h, 'Bea');
    // Bea's browser signs in: its name and streaks join the account.
    expect((await h.call('POST', '/api/me', { token: TOKEN_B }, { authorization: `Bearer ${SESSION}` })).status).toBe(200);
    expect((await platformCall(h)).body.forgotten).toBe(true);
    expect(await names(h)).toEqual([]);
    expect(await h.kv.keys(`seen/${await browser(TOKEN_B)}/`)).toEqual([]);
  });

  it('cannot reach what a browser played signed out and never moved to the account; that browser’s Forget me can', async () => {
    const h = harness();
    await accountOnBoard(h, 'Ada');
    await browserOnBoard(h, 'Bob');
    expect((await platformCall(h)).body.forgotten).toBe(true);
    expect(await names(h)).toEqual(['Bob']);
    expect(await h.kv.get(`player/${await browser(TOKEN_B)}`)).not.toBeNull();
    // A browser alone: nothing of the account's, so nothing to forget.
    const g = harness();
    await browserOnBoard(g, 'Bob');
    expect((await platformCall(g)).body.forgotten).toBe(false);
    expect(await names(g)).toEqual(['Bob']);
    // In that browser, Forget me removes it.
    expect((await h.call('POST', '/api/forget', { token: TOKEN_B })).body).toMatchObject({ forgotten: true, onBoard: true });
    expect(await names(h)).toEqual([]);
  });

  it.each([
    ['a session the sign-in service refuses', 'expired.session.token', 401],
    ['a sign-in service that cannot answer', 'down.session.token', 503],
    ['a bearer that is not a session', 'not-a-session-at-all', 401],
  ])('answers no 200 for %s, and removes nothing, so the platform deletes nothing', async (_what, session, status) => {
    const h = harness();
    await accountOnBoard(h);
    const r = await platformCall(h, session);
    expect(r.status).toBe(status);
    expect(r.body.forgotten).toBeUndefined();
    expect(await names(h)).toEqual(['Ada']);
  });

  it('answers 503 and removes nothing when the store fails', async () => {
    const h = harness();
    await accountOnBoard(h);
    const real = h.kv;
    const failing: KV = { get: (k) => real.get(k), create: (k, v) => real.create(k, v), replace: (k, v, e) => real.replace(k, v, e), keys: (p) => real.keys(p), delete: async () => Promise.reject(new Error('store down')) };
    h.deps.kv = failing;
    const r = await platformCall(h);
    expect(r.status).toBe(503);
    expect(r.body.forgotten).toBeUndefined();
  });

  it('answers 429 past the hourly limit from one address, without a 200, so the platform deletes nothing', async () => {
    const h = harness({ clientIp: '203.0.113.7' });
    await accountOnBoard(h);
    let last = 200;
    for (let i = 0; i < 1_000 && last !== 429; i++) last = (await platformCall(h, 'expired.session.token')).status;
    expect(last).toBe(429);
    const r = await platformCall(h);
    expect(r.status).toBe(429);
    expect(await names(h)).toEqual(['Ada']);
  });

  it('checks the session within the platform’s 8 seconds: a sign-in service that hangs is given up at AUTH_TIMEOUT_MS', async () => {
    expect(AUTH_TIMEOUT_MS).toBeLessThan(PLATFORM_TIMEOUT_MS / 2);
    const hang = supabaseUser({
      timeoutMs: 50,
      fetch: ((_u: unknown, init?: RequestInit) =>
        new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))))) as typeof fetch,
    });
    const h = harness({ verifyUser: hang });
    const started = Date.now();
    const r = await platformCall(h);
    expect(r.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(PLATFORM_TIMEOUT_MS);
  });

  it('never logs the session', async () => {
    const lines: string[] = [];
    const h = harness({ log: (m) => void lines.push(m) });
    await accountOnBoard(h);
    await platformCall(h, 'down.session.token');
    h.deps.kv = { ...h.kv, get: (k) => h.kv.get(k), create: (k, v) => h.kv.create(k, v), replace: (k, v, e) => h.kv.replace(k, v, e), keys: (p) => h.kv.keys(p), delete: async () => Promise.reject(new Error('store down')) };
    await platformCall(h);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain('session.token');
      expect(line).not.toContain('Bearer');
    }
  });
});

describe('what the page and the README say about it', () => {
  it('no longer says a deletion from another app does not reach this game, and says what happens instead', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['index.html', 'README.md', 'DEPLOY.md']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/does not\s+reach this game/);
    }
    const page = readFileSync('index.html', 'utf8');
    expect(page).toContain('Deleting your HintWise account, here or in any other HintWise app, removes your name and streaks here too');
    expect(page).toContain('if this game does not confirm that within 8 seconds, your account is not deleted, and the deletion tells you so and asks you to try again in a minute (later, when this game is busy)');
    expect(page).toContain('What a browser played signed out stays with that browser until you sign in there');
  });
});
