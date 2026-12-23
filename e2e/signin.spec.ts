/**
 * Sign-in in a real browser, with the sign-in controls drawn (sign-in review,
 * AM.43). The walkthrough's build has no Supabase values, so it draws no
 * sign-in control and never meets the policy for them. This file builds the
 * page with the two public values from netlify.toml, as Netlify does, serves
 * it with the real handler and a stand-in for the auth check, and answers
 * every request to auth.hintwise.org inside the test: nothing leaves the
 * machine. Every test fails on a policy violation.
 */
import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { localApi } from '../local-api';
import { AUTH_URL, PUBLIC_ANON_KEY, type VerifyUser } from '../netlify/functions/lib/auth';
import { withDeck, type Row } from '../netlify/functions/lib/deck';

const PORT = 4174;
const BASE = `http://localhost:${PORT}`;
interface User {
  id: string;
  email: string;
}

/** Each test signs in as its own account: the tests share one server, and so one store. */
function newUser(name: string): User {
  return { id: randomUUID(), email: `${name}@example.com` };
}

// The test knows the answers from the data files; the page never does.
const rows = (file: string): Row[] => JSON.parse(readFileSync(file, 'utf8'));
const PUZZLES = [...withDeck(rows('data/sayings.json'), 'sayings'), ...withDeck(rows('data/texts.json'), 'texts')];
const ANSWER_BY_MESS = new Map(PUZZLES.map((p) => [p.mess, p.answer]));

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** A session as the auth service gives one: its token carries `sub`, `exp` and the sign-in time (`amr`). */
function sessionFor(user: User, signedInMinutesAgo = 0) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', exp: now + 3600, amr: [{ method: 'otp', timestamp: now - signedInMinutesAgo * 60 }] };
  return {
    access_token: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.signature`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: 'refresh-token',
    user: { id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-12-01T00:00:00Z' },
  };
}

/** The function's check of a session, standing in for GET /auth/v1/user: the token's own `sub` and `exp`. */
const standIn: VerifyUser = async (token) => {
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown; exp?: unknown };
    if (typeof p.sub === 'string' && typeof p.exp === 'number' && p.exp * 1000 > Date.now()) return { kind: 'user', id: p.sub };
  } catch {
    // not a token
  }
  return { kind: 'signed-out' };
};

let out = '';
let server: PreviewServer | null = null;

test.beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'acm-signin-'));
  process.env.VITE_SUPABASE_URL = AUTH_URL;
  process.env.VITE_SUPABASE_ANON_KEY = PUBLIC_ANON_KEY;
  await build({ configFile: 'vite.config.ts', logLevel: 'warn', build: { outDir: out, emptyOutDir: true } });
  server = await preview({
    configFile: false,
    logLevel: 'warn',
    build: { outDir: out },
    preview: { port: PORT, strictPort: true },
    plugins: [{ name: 'api-with-sign-in', configurePreviewServer: (s) => void s.middlewares.use(localApi({ puzzles: PUZZLES, verifyUser: standIn })) }],
  });
});

test.afterAll(async () => {
  await server?.close();
  if (out) rmSync(out, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { cspViolations: string[] }).cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { cspViolations: string[] }).cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
});

test.afterEach(async ({ page }) => {
  const violations = await page.evaluate(() => (window as unknown as { cspViolations?: string[] }).cspViolations ?? []);
  expect(violations).toEqual([]);
});

/** Answers auth.hintwise.org inside the test, and notes each call in order. */
async function authService(page: Page, user: User, calls: string[] = []) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  const reply = (route: Route, status: number, body?: unknown) =>
    route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) });
  await page.route(`${AUTH_URL}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    calls.push(url.pathname);
    const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    switch (url.pathname) {
      case '/functions/v1/sign-in-link':
        return reply(route, 200, body.action === 'verify' ? { status: 'verified', tokenHash: 'token-hash' } : { status: 'sent', withCode: true });
      case '/auth/v1/verify':
      case '/auth/v1/token':
        return reply(route, 200, sessionFor(user));
      case '/auth/v1/authorize':
        return route.fulfill({ status: 302, headers: { location: `${BASE}/?code=pkce-code` } });
      case '/auth/v1/user':
        return reply(route, 200, sessionFor(user).user);
      case '/auth/v1/logout':
        return route.fulfill({ status: 204, headers: cors });
      case '/rest/v1/rpc/ensure_profile':
        return reply(route, 200, null);
      case '/functions/v1/delete-account':
        return reply(route, 200, { status: 'deleted' });
      default:
        return reply(route, 404, { message: `not answered in the test: ${url.pathname}` });
    }
  });
  return calls;
}

/** The page opens already signed in: a session stored where supabase-js keeps it. */
async function storedSession(page: Page, user: User, signedInMinutesAgo = 0) {
  const session = sessionFor(user, signedInMinutesAgo);
  await page.addInitScript((s) => {
    if (!sessionStorage.getItem('acm-test-seeded')) {
      localStorage.setItem('sb-auth-auth-token', s);
      sessionStorage.setItem('acm-test-seeded', '1');
    }
  }, JSON.stringify(session));
  return session;
}

/** The API requests the page sends, with their bearer and body. */
function apiRequests(page: Page, order: string[] = []) {
  const seen: { path: string; bearer: string | null; body: Record<string, unknown> }[] = [];
  page.on('request', (r: Request) => {
    const url = new URL(r.url());
    if (!url.pathname.startsWith('/api/') || r.method() !== 'POST') return;
    order.push(url.pathname);
    seen.push({ path: url.pathname, bearer: r.headers().authorization ?? null, body: (r.postDataJSON() ?? {}) as Record<string, unknown> });
  });
  return seen;
}

async function answerFor(page: Page): Promise<string> {
  await expect(page.locator('#play')).toBeVisible();
  await expect(page.locator('#mess')).not.toBeEmpty();
  const answer = ANSWER_BY_MESS.get((await page.locator('#mess').textContent()) ?? '');
  if (!answer) throw new Error('no answer for this sentence');
  return answer;
}

async function solve(page: Page, n: number) {
  for (let i = 1; i <= n; i++) {
    const streak = Number(await page.locator('#streak').textContent());
    await page.getByLabel('What did it really say?').fill(await answerFor(page));
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.locator('#streak')).toHaveText(String(streak + 1));
  }
}

async function miss(page: Page) {
  await page.getByLabel('What did it really say?').fill('this is not it at all');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByRole('heading', { name: 'Streak over' })).toBeVisible();
}

const local = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), `acm:${key}`);

test('an emailed code signs in; a game begun before goes on under the account; sign-out starts afresh', async ({ page }) => {
  const user = newUser('emailed');
  const calls = await authService(page, user);
  const api = apiRequests(page);
  await page.goto(BASE);
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email code' })).toBeVisible();

  await page.getByRole('button', { name: 'Start' }).click();
  await solve(page, 1);
  expect(api.find((r) => r.path === '/api/runs')?.bearer).toBeNull();
  const deviceCode = await local(page, 'token');

  await page.getByRole('button', { name: 'Email code' }).click();
  await page.getByLabel('Email for a sign-in code').fill(user.email);
  await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
  // The code box is drawn again once the send is answered: type only after that.
  await expect(page.getByRole('status').filter({ hasText: 'We sent a 6-digit code' })).toBeVisible();
  await page.getByLabel('Sign-in code').fill('123456');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: `Signed in as ${user.email}` })).toBeVisible();
  expect(calls).toContain('/auth/v1/verify');
  // The merge goes with the session and this browser's code.
  await expect.poll(() => api.some((r) => r.path === '/api/me' && r.bearer?.startsWith('Bearer ') && r.body.token === deviceCode)).toBe(true);

  // The game on screen goes on, and is scored under the account.
  await solve(page, 1);
  await miss(page);
  await page.getByLabel('Your name for the leaderboard').fill('Ada Signed');
  await page.getByRole('button', { name: 'Add me' }).click();
  await expect(page.locator('#name-status')).toHaveText(/On the board as Ada Signed/);
  expect(api.find((r) => r.path === '/api/scores')?.bearer).toMatch(/^Bearer /);

  // Sign-out: the last person's result leaves the screen, and the browser gets a new code and no name (AM.40, AM.41).
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.locator('#setup')).toBeVisible();
  await expect(page.locator('#name-status')).toHaveText('');
  await expect.poll(() => local(page, 'token')).not.toBe(deviceCode);
  expect(await local(page, 'name')).toBeNull();
  // The board still shows the account's name: only the browser forgot it.
  await expect(page.locator('#board-body')).toContainText('Ada Signed');
});

test('Google: the browser leaves for the sign-in service and comes back signed in, with a clean address', async ({ page }) => {
  const user = newUser('google');
  await authService(page, user);
  const api = apiRequests(page);
  await page.goto(BASE);
  const leaving = page.waitForRequest((r) => r.url().startsWith(`${AUTH_URL}/auth/v1/authorize`));
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  const authorize = new URL((await leaving).url());
  expect(authorize.searchParams.get('provider')).toBe('google');
  expect(authorize.searchParams.get('prompt')).toBe('select_account');
  expect(authorize.searchParams.get('code_challenge')).toBeTruthy();
  expect(authorize.searchParams.get('redirect_to')).toBe(`${BASE}/`);
  await expect(page.getByRole('button', { name: `Signed in as ${user.email}` })).toBeVisible();
  await expect.poll(() => page.url()).toBe(`${BASE}/`);
  await expect.poll(() => api.some((r) => r.path === '/api/me' && r.bearer?.startsWith('Bearer '))).toBe(true);
});

test('Start pressed while the sign-in code still loads goes with the session (AM.16)', async ({ page }) => {
  const user = newUser('early');
  await authService(page, user);
  const session = await storedSession(page, user);
  const api = apiRequests(page);
  // Hold the sign-in code back until the test has pressed Start and seen the start wait for it.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/assets\/(signin|auth|supabase)-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Start' })).toBeDisabled();
  expect(api.filter((r) => r.path === '/api/runs')).toEqual([]);
  release();
  await expect(page.locator('#play')).toBeVisible();
  expect(api.find((r) => r.path === '/api/runs')?.bearer).toBe(`Bearer ${session.access_token}`);
});

test('a page that opens signed out after a session ended while it was closed starts afresh, and only then (AM.40, AM.48)', async ({ page }) => {
  const user = newUser('ended');
  await authService(page, user);
  const ended = { 'acm:signed-in': '1', 'acm:merged': '1', 'acm:name': 'From the account', 'acm:token': 'T'.repeat(43) };
  await page.addInitScript((seed) => {
    if (!sessionStorage.getItem('acm-test-seeded')) {
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      sessionStorage.setItem('acm-test-seeded', '1');
    }
  }, ended);
  await page.goto(BASE);
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect.poll(() => local(page, 'name')).toBeNull();
  expect(await local(page, 'signed-in')).toBeNull();
  expect(await local(page, 'token')).not.toBe(ended['acm:token']);

  // Nobody was signed in here: a page that opens signed out keeps the browser's own name and code.
  await page.evaluate(() => {
    localStorage.setItem('acm:name', 'Browser Own');
    localStorage.setItem('acm:token', 'B'.repeat(43));
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  expect(await local(page, 'name')).toBe('Browser Own');
  expect(await local(page, 'token')).toBe('B'.repeat(43));
});

test('Delete my account removes the game’s data first, then asks the platform', async ({ page }) => {
  const user = newUser('deleting');
  const order: string[] = [];
  await authService(page, user, order);
  await storedSession(page, user, 1);
  const api = apiRequests(page, order);
  await page.goto(BASE);
  await expect(page.getByRole('button', { name: `Signed in as ${user.email}` })).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();
  await solve(page, 1);
  await miss(page);
  await page.getByLabel('Your name for the leaderboard').fill('Del Me');
  await page.getByRole('button', { name: 'Add me' }).click();
  await expect(page.locator('#board-body')).toContainText('Del Me');

  await page.getByRole('button', { name: `Signed in as ${user.email}` }).click();
  await page.locator('summary', { hasText: 'Delete my account' }).click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByText('Your account and your data in every HintWise app are deleted.')).toBeVisible();
  expect(api.some((r) => r.path === '/api/forget' && r.body.deleting === true && r.bearer?.startsWith('Bearer '))).toBe(true);
  const forget = order.indexOf('/api/forget');
  expect(forget).toBeGreaterThanOrEqual(0);
  expect(order.indexOf('/functions/v1/delete-account')).toBeGreaterThan(forget);
  await expect(page.locator('#board-body')).not.toContainText('Del Me');
});

test('Delete my account with a sign-in 20 minutes old asks to sign in again and deletes nothing (AM.38, AM.44)', async ({ page }) => {
  const user = newUser('old-sign-in');
  const calls = await authService(page, user);
  await storedSession(page, user, 20);
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Start' }).click();
  await solve(page, 1);
  await miss(page);
  await page.getByLabel('Your name for the leaderboard').fill('Still Here');
  await page.getByRole('button', { name: 'Add me' }).click();
  await expect(page.locator('#board-body')).toContainText('Still Here');

  await page.getByRole('button', { name: `Signed in as ${user.email}` }).click();
  await page.locator('summary', { hasText: 'Delete my account' }).click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByText('For your safety, sign in again, then delete your account within 15 minutes.')).toBeVisible();
  expect(calls).not.toContain('/functions/v1/delete-account');
  await page.reload();
  await expect(page.locator('#board-body')).toContainText('Still Here');
});
