// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { AuthCallback } from '../src/lib/auth';
import { deletingFetch, GAME_DATA_NOT_REMOVED, startSignIn, type SignInDeps } from '../src/signin';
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

describe('deleting the account', () => {
  const init = { method: 'POST', headers: { authorization: 'Bearer sess-1', 'content-type': 'application/json' }, body: '{"confirm":"DELETE"}' };

  it('removes the game’s data with the session first, then asks the platform', async () => {
    const order: string[] = [];
    const send = vi.fn(async () => {
      order.push('platform');
      return new Response('{"status":"deleted"}', { status: 200 });
    });
    const f = deletingFetch({ forgetGameData: async (s) => void order.push(`game:${s}`) }, send as unknown as typeof fetch);
    const res = await f('https://auth.hintwise.org/functions/v1/delete-account', init);
    expect(res.status).toBe(200);
    expect(order).toEqual(['game:sess-1', 'platform']);
  });

  it('does not delete the account when the game’s data could not be removed', async () => {
    const send = vi.fn();
    const f = deletingFetch({ forgetGameData: async () => Promise.reject(new Error('down')) }, send as unknown as typeof fetch);
    const res = await f('https://x', init);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'error', message: GAME_DATA_NOT_REMOVED });
    expect(send).not.toHaveBeenCalled();
    const noSession = await deletingFetch({ forgetGameData: async () => {} }, send as unknown as typeof fetch)('https://x', { headers: {} });
    expect(noSession.status).toBe(503);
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
