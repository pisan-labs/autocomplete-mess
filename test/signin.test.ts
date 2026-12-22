// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { AuthCallback } from '../src/lib/auth';
import { deletingFetch, GAME_DATA_NOT_REMOVED, GAME_DATA_WINDOW_MS, SIGN_IN_AGAIN_FIRST, signedInAt, startSignIn, type SignInDeps } from '../src/signin';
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
    expect(startSignIn(document.createElement('div'), { onChange: () => {}, forgetGameData: async () => {} }, deps)).toBeNull();
    expect(mounted).toEqual([]);
  });

  it('mounts the controls and reports each sign-in and sign-out once', async () => {
    const { deps, mounted, fire } = fakeDeps();
    const changes: boolean[] = [];
    const el = document.createElement('div');
    const s = startSignIn(el, { onChange: (v) => changes.push(v), forgetGameData: async () => {} }, deps);
    expect(mounted[0]).toEqual([el, { deleteOptions: { fetch: expect.any(Function) } }]);
    fire(null); // the page opens signed out: nothing to report
    fire(user('a'));
    fire(user('a')); // a token refresh
    fire(null);
    fire(user('b'));
    expect(changes).toEqual([true, false, true]);
    expect(await s!.session()).toBe('tok');
  });
});

/** A session token whose sign-in was `minutesAgo` before `NOW` (only its amr is read on the page). */
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);
const jwt = (payload: unknown) => `h.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;
const signedIn = (minutesAgo: number) => jwt({ amr: [{ method: 'otp', timestamp: (NOW - minutesAgo * 60_000) / 1000 }] });

describe('deleting the account', () => {
  const recent = signedIn(2);
  const init = { method: 'POST', headers: { authorization: `Bearer ${recent}`, 'content-type': 'application/json' }, body: '{"confirm":"DELETE"}' };

  it('removes the game’s data with the session first, then asks the platform', async () => {
    const order: string[] = [];
    const send = vi.fn(async () => {
      order.push('platform');
      return new Response('{"status":"deleted"}', { status: 200 });
    });
    const f = deletingFetch({ forgetGameData: async (s) => void order.push(`game:${s === recent}`) }, send as unknown as typeof fetch, () => NOW);
    const res = await f('https://auth.hintwise.org/functions/v1/delete-account', init);
    expect(res.status).toBe(200);
    expect(order).toEqual(['game:true', 'platform']);
  });

  it('does not delete the account when the game’s data could not be removed', async () => {
    const send = vi.fn();
    const f = deletingFetch({ forgetGameData: async () => Promise.reject(new Error('down')) }, send as unknown as typeof fetch, () => NOW);
    const res = await f('https://x', init);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'error', message: GAME_DATA_NOT_REMOVED });
    expect(send).not.toHaveBeenCalled();
    const noSession = await deletingFetch({ forgetGameData: async () => {} }, send as unknown as typeof fetch)('https://x', { headers: {} });
    expect(noSession.status).toBe(503);
  });
});

describe('the sign-in’s age before Delete my account (AM.15 point 1, AM.38)', () => {
  const now = NOW;
  const at = signedIn;
  const call = (token: string) => ({ method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{"confirm":"DELETE"}' });

  it('reads the newest sign-in time from the token, as the platform does', () => {
    expect(signedInAt(at(5))).toBe(now - 5 * 60_000);
    expect(signedInAt(jwt({ amr: [{ timestamp: 1 }, { timestamp: 2 }] }))).toBe(2_000);
    expect(signedInAt(jwt({}))).toBeNull();
    expect(signedInAt('not-a-jwt')).toBeNull();
    expect(signedInAt('a.%%%.c')).toBeNull();
  });

  /** The platform's rule (claude-built-apps platform/src/account/delete-service.ts): 15 minutes by its own clock. */
  const PLATFORM_WINDOW_MS = 15 * 60 * 1000;

  // The review's table: whatever the sign-in's age and the browser's clock, the account never goes while the game's data stays.
  it.each([
    { age: 13.9, skew: 0, game: true, account: true },
    { age: 14.5, skew: 0, game: false, account: false },
    { age: 15, skew: 0, game: false, account: false },
    { age: 15.5, skew: 0, game: false, account: false },
    { age: 10, skew: 5, game: false, account: false },
    { age: 3, skew: 12, game: false, account: false },
    // A slow browser clock: the game's data goes and the platform asks to sign in again, the lesser harm.
    { age: 16, skew: -3, game: true, account: false },
  ])('signed in $age minutes ago, browser clock $skew minutes off: game data $game, account $account', async ({ age, skew, game, account }) => {
    const token = at(age);
    let removed = false;
    let deleted = false;
    const platform = vi.fn(async () => {
      const ok = now - signedInAt(token)! <= PLATFORM_WINDOW_MS;
      deleted = ok;
      return new Response(JSON.stringify(ok ? { status: 'deleted' } : { status: 'reauth', message: 'again' }), { status: ok ? 200 : 403 });
    });
    const f = deletingFetch({ forgetGameData: async () => void (removed = true) }, platform as unknown as typeof fetch, () => now + skew * 60_000);
    const res = await f('https://x', call(token));
    expect({ game: removed, account: deleted }).toEqual({ game, account });
    expect(deleted && !removed).toBe(false);
    if (!game && !account) {
      expect(platform).not.toHaveBeenCalled();
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ status: 'reauth', message: SIGN_IN_AGAIN_FIRST });
    }
  });

  it('asks to sign in again, and asks the platform nothing, when the token has no readable sign-in time', async () => {
    const forget = vi.fn(async () => {});
    const platform = vi.fn();
    const f = deletingFetch({ forgetGameData: forget }, platform as unknown as typeof fetch, () => now);
    expect((await f('https://x', call(jwt({})))).status).toBe(403);
    expect(forget).not.toHaveBeenCalled();
    expect(platform).not.toHaveBeenCalled();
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
