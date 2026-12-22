// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { AuthCallback } from '../src/lib/auth';
import { deletingFetch, GAME_DATA_GONE_NO_SERVICE, GAME_DATA_GONE_SIGN_IN_AGAIN, GAME_DATA_NOT_REMOVED, startSignIn, type SignInDeps } from '../src/signin';
import { GAME_DATA_WINDOW_MS, SIGN_IN_AGAIN_FIRST, signedInAt } from '../src/shared/session-age';
import { finishedRun, harness, HARNESS_NOW, sessionSignedIn, TOKEN_A } from './helpers';
import { sessionFrom } from '../src/lib/session';
import { CSP, cspFor, FOOTER_STYLE_CSP, GOOGLE_G_STYLE_ATTRS_CSP, SIGN_IN_STYLE_CSP, THEME_INIT_CSP } from '../csp';
import { SIGN_IN_ENABLED } from '../src/shared/config';
import { PUBLIC_ANON_KEY } from '../netlify/functions/lib/auth';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SIGN_IN_CSS } from '../src/lib/signin-styles';

const user = (id: string) => ({ id, email: `${id}@example.com` }) as unknown as Parameters<AuthCallback>[0];

function fakeDeps(over: Partial<SignInDeps> = {}) {
  let listener: AuthCallback = () => {};
  const mounted: unknown[] = [];
  const deps: SignInDeps = {
    mountSignIn: ((el: HTMLElement, opts: unknown) => {
      mounted.push([el, opts]);
      return () => {};
    }) as SignInDeps['mountSignIn'],
    onAuth: (cb) => {
      listener = cb;
      return () => {};
    },
    currentToken: async () => 'tok',
    hasSupabase: () => true,
    ...over,
  };
  return { deps, mounted, fire: (u: Parameters<AuthCallback>[0]) => listener(u, null) };
}

describe('starting sign-in', () => {
  it('does nothing when the build has no sign-in values', () => {
    const { deps, mounted } = fakeDeps({ hasSupabase: () => false });
    expect(startSignIn(document.createElement('div'), { onChange: () => {}, forgetGameData: async () => 'removed' }, deps)).toBeNull();
    expect(mounted).toEqual([]);
  });

  it('mounts the controls and reports each sign-in and sign-out once, and the state the page opened in', async () => {
    const { deps, mounted, fire } = fakeDeps();
    const changes: [boolean, boolean][] = [];
    const el = document.createElement('div');
    const s = startSignIn(el, { onChange: (v, atOpen) => changes.push([v, atOpen]), forgetGameData: async () => 'removed' }, deps);
    expect(mounted[0]).toEqual([el, { deleteOptions: { fetch: expect.any(Function) } }]);
    fire(null); // the page opens signed out: the game decides whether that undoes anything (AM.40)
    fire(user('a'));
    fire(user('a')); // a token refresh
    fire(null);
    fire(user('b'));
    expect(changes).toEqual([
      [false, true],
      [true, false],
      [false, false],
      [true, false],
    ]);
    expect(await s!.session()).toBe('tok');
  });
});

/** A token with any payload (only the sign-in time in it is read). */
const jwt = (payload: unknown) => `h.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;

describe('deleting the account', () => {
  const session = sessionSignedIn(2);
  const init = { method: 'POST', headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' }, body: '{"confirm":"DELETE"}' };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('removes the game’s data with the session first, then asks the platform', async () => {
    const order: string[] = [];
    const send = vi.fn(async () => {
      order.push('platform');
      return json(200, { status: 'deleted' });
    });
    const f = deletingFetch({ forgetGameData: async (s) => (order.push(`game:${s === session}`), 'removed') }, send as unknown as typeof fetch);
    const res = await f('https://auth.hintwise.org/functions/v1/delete-account', init);
    expect(res.status).toBe(200);
    expect(order).toEqual(['game:true', 'platform']);
  });

  it('does not delete the account when the game’s data could not be removed', async () => {
    const send = vi.fn();
    const f = deletingFetch({ forgetGameData: async () => Promise.reject(new Error('down')) }, send as unknown as typeof fetch);
    const res = await f('https://x', init);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'error', message: GAME_DATA_NOT_REMOVED });
    expect(send).not.toHaveBeenCalled();
    const forget = vi.fn(async () => 'removed' as const);
    const noSession = await deletingFetch({ forgetGameData: forget }, send as unknown as typeof fetch)('https://x', { headers: {} });
    expect(noSession.status).toBe(503);
    expect(forget).not.toHaveBeenCalled();
  });

  it('asks the platform nothing when the game’s server finds the sign-in too old', async () => {
    const send = vi.fn();
    const res = await deletingFetch({ forgetGameData: async () => 'reauth' }, send as unknown as typeof fetch)('https://x', init);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ status: 'reauth', message: SIGN_IN_AGAIN_FIRST });
    expect(send).not.toHaveBeenCalled();
  });

  it('says the game’s data is gone when the platform then refuses or cannot be reached', async () => {
    const removed = { forgetGameData: async () => 'removed' as const };
    const reauth = await deletingFetch(removed, (async () => json(403, { status: 'reauth', message: 'again' })) as unknown as typeof fetch)('https://x', init);
    expect(await reauth.json()).toEqual({ status: 'reauth', message: GAME_DATA_GONE_SIGN_IN_AGAIN });
    const offline = await deletingFetch(removed, (async () => Promise.reject(new TypeError('network'))) as unknown as typeof fetch)('https://x', init);
    expect(offline.status).toBe(503);
    expect(await offline.json()).toEqual({ status: 'error', message: GAME_DATA_GONE_NO_SERVICE });
    // Any other answer is the platform's own, passed on as it came.
    const other = await deletingFetch(removed, (async () => json(403, { status: 'error', message: 'Type DELETE' })) as unknown as typeof fetch)('https://x', init);
    expect(await other.json()).toEqual({ status: 'error', message: 'Type DELETE' });
  });
});

describe('the sign-in’s age before Delete my account (AM.15 point 1, AM.38, AM.44)', () => {
  /** The platform's rule (claude-built-apps platform/src/account/delete-service.ts): 15 minutes by its own clock. */
  const PLATFORM_WINDOW_MS = 15 * 60 * 1000;

  it('reads the newest sign-in time from the token, as the platform does', () => {
    const now = HARNESS_NOW.getTime();
    expect(signedInAt(sessionSignedIn(5))).toBe(now - 5 * 60_000);
    expect(signedInAt(jwt({ amr: [{ timestamp: 1 }, { timestamp: 2 }] }))).toBe(2_000);
    expect(signedInAt(jwt({}))).toBeNull();
    expect(signedInAt('not-a-jwt')).toBeNull();
    expect(signedInAt('a.%%%.c')).toBeNull();
  });

  // The review's table, run through the real function (/api/forget with `deleting`) and a stand-in for the platform:
  // whatever the sign-in's age and the clocks, the account never goes while the game's data stays.
  it.each([
    { age: 1, fn: 0, browser: 0, game: true, account: true },
    { age: 13.9, fn: 0, browser: 0, game: true, account: true },
    { age: 14.5, fn: 0, browser: 0, game: false, account: false },
    { age: 15, fn: 0, browser: 0, game: false, account: false },
    { age: 15.5, fn: 0, browser: 0, game: false, account: false },
    // The browser's clock plays no part now (AM.44): fast or slow, the answer is the function's.
    { age: 3, fn: 0, browser: 12, game: true, account: true },
    { age: 10, fn: 0, browser: 5, game: true, account: true },
    { age: 16, fn: 0, browser: -3, game: false, account: false },
    // The two servers' clocks over a minute apart: the lesser harm, and the panel says what happened.
    { age: 15.5, fn: -2, browser: 0, game: true, account: false },
    { age: 13.5, fn: 1, browser: 0, game: false, account: false },
  ])('signed in $age minutes ago, function clock $fn, browser clock $browser: game data $game, account $account', async ({ age, fn, browser, game, account }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(HARNESS_NOW.getTime() + browser * 60_000);
    try {
      const h = harness();
      await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), token: TOKEN_A, name: 'Ada' });
      h.clock.now = new Date(HARNESS_NOW.getTime() + fn * 60_000);
      const token = sessionSignedIn(age);
      let deleted = false;
      const platform = vi.fn(async () => {
        deleted = HARNESS_NOW.getTime() - signedInAt(token)! <= PLATFORM_WINDOW_MS;
        return new Response(JSON.stringify(deleted ? { status: 'deleted' } : { status: 'reauth', message: 'again' }), { status: deleted ? 200 : 403 });
      });
      const forgetGameData = async (session: string): Promise<'removed' | 'reauth'> => {
        const r = await h.call('POST', '/api/forget', { token: TOKEN_A, deleting: true }, { authorization: `Bearer ${session}` });
        if (r.body.error === 'reauth') return 'reauth';
        if (r.status !== 200) throw new Error(String(r.body.error));
        return 'removed';
      };
      const res = await deletingFetch({ forgetGameData }, platform as unknown as typeof fetch)('https://x', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
      const removed = ((await h.call('GET', '/api/board?mode=sayings-type')).body.entries as unknown[]).length === 0;
      expect({ game: removed, account: deleted }).toEqual({ game, account });
      expect(deleted && !removed).toBe(false);
      if (!game) {
        expect(platform).not.toHaveBeenCalled();
        expect(await res.json()).toEqual({ status: 'reauth', message: SIGN_IN_AGAIN_FIRST });
      } else if (!account) {
        expect(await res.json()).toEqual({ status: 'reauth', message: GAME_DATA_GONE_SIGN_IN_AGAIN });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the game’s window a minute inside the platform’s', () => {
    expect(GAME_DATA_WINDOW_MS).toBe(PLATFORM_WINDOW_MS - 60_000);
  });
});

describe('sign-in is switched on (the owner, 22 December 2026: "Deploy asap with login")', () => {
  it('in the page and in the function', () => {
    expect(SIGN_IN_ENABLED).toBe(true);
    expect(readFileSync('netlify/functions/api.mts', 'utf8')).toMatch(/const verifyUser = SIGN_IN_ENABLED \? supabaseUser\(\) : undefined;/);
  });
});

describe('the session while the sign-in code loads (review of main, AM.16)', () => {
  it('waits for the sign-in code instead of answering "signed out" at once', async () => {
    let loaded: (s: { session(): Promise<string | null> }) => void = () => {};
    const ready = new Promise<{ session(): Promise<string | null> } | null>((r) => (loaded = r));
    const session = sessionFrom(() => ready);
    const asked = session();
    loaded({ session: async () => 'the.session.token' });
    expect(await asked).toBe('the.session.token');
  });

  it('counts a sign-in code that fails to load, or is off, as signed out', async () => {
    expect(await sessionFrom(() => Promise.reject(new Error('offline')))()).toBeNull();
    expect(await sessionFrom(() => Promise.resolve(null))()).toBeNull();
  });
});

describe('the CSP with and without sign-in', () => {
  const cspHash = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;

  it('pins the sign-in style hashes to the copied files', () => {
    expect(cspHash(SIGN_IN_CSS)).toBe(SIGN_IN_STYLE_CSP);
    const svg = readFileSync('src/lib/google-g-light.svg', 'utf8');
    const attrs = [...new Set([...svg.matchAll(/ style="([^"]*)"/g)].map((m) => m[1]))];
    expect(attrs.map(cspHash)).toEqual([...GOOGLE_G_STYLE_ATTRS_CSP]);
  });

  it('adds only what sign-in needs, and nothing unsafe-inline', () => {
    const off = cspFor(false);
    const on = cspFor(true);
    expect(off).not.toContain('challenges.cloudflare.com');
    expect(off).not.toContain('unsafe-hashes');
    expect(on).toContain(`script-src 'self' ${THEME_INIT_CSP} https://challenges.cloudflare.com`);
    expect(on).toContain(`style-src 'self' ${FOOTER_STYLE_CSP} ${SIGN_IN_STYLE_CSP} 'unsafe-hashes' ${GOOGLE_G_STYLE_ATTRS_CSP.join(' ')}`);
    expect(on).toContain('frame-src https://challenges.cloudflare.com https://*.challenges.cloudflare.com');
    for (const p of [on, off]) expect(p).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(CSP).toBe(cspFor(SIGN_IN_ENABLED));
  });

  it('builds with the platform’s public sign-in values', () => {
    const toml = readFileSync('netlify.toml', 'utf8');
    expect(toml).toContain('VITE_SUPABASE_URL = "https://auth.hintwise.org"');
    expect(toml).toContain(`VITE_SUPABASE_ANON_KEY = "${PUBLIC_ANON_KEY}"`);
  });
});
