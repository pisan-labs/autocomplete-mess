// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { boot, type SignInModules } from '../src/boot';
import { httpApi, type Api, type Identity } from '../src/lib/api';
import { localState } from '../src/lib/local';
import type { SignInHooks } from '../src/signin';
import { handle, harness, sessionSignedIn } from './helpers';

const page = readFileSync('index.html', 'utf8');
const body = page.slice(page.indexOf('<body>') + '<body>'.length, page.indexOf('</body>'));

/** The real API on a harness, with every identity it was given recorded. */
function recorded() {
  const h = harness();
  const real = httpApi((async (url: RequestInfo | URL, init?: RequestInit) => handle(new Request(`http://localhost${String(url)}`, init), h.deps)) as typeof fetch);
  const sent: { call: string; who: Identity | undefined; deleting?: boolean }[] = [];
  const api: Api = {
    ...real,
    start: (mode, who) => (sent.push({ call: 'start', who }), real.start(mode, who)),
    me: (who) => (sent.push({ call: 'me', who }), real.me(who)),
    forget: (who, runId, board, deleting) => (sent.push({ call: 'forget', who, deleting }), real.forget(who, runId, board, deleting)),
  };
  return { h, api, sent };
}

/** Sign-in modules whose code "arrives" when `load()` is called; the hooks the game gave the panel are kept. */
function lateSignIn(session: string | null, drawn = true) {
  let load: () => void = () => {};
  const arrived = new Promise<void>((r) => (load = r));
  let hooks: SignInHooks | null = null;
  const modules: SignInModules = {
    startSignIn: (_el, h) => {
      hooks = h;
      return drawn ? { session: async () => session } : null;
    },
    mountSignIn: () => () => {},
    onAuth: () => () => {},
    currentToken: async () => session,
    hasSupabase: () => drawn,
  };
  return { loadSignIn: vi.fn(() => arrived.then(() => modules)), load: () => load(), hooks: () => hooks };
}

function mount(api: Api, signIn: ReturnType<typeof lateSignIn>, signInEnabled = true) {
  localStorage.clear();
  document.body.innerHTML = body;
  return boot({ doc: document, api, local: localState(localStorage), signInEnabled, loadSignIn: signIn.loadSignIn });
}

describe('the page’s wiring (sign-in review, AM.43)', () => {
  it('a game started while the sign-in code still loads goes with its session (AM.16)', async () => {
    const { api, sent } = recorded();
    const signIn = lateSignIn('good.session.token');
    mount(api, signIn);
    document.querySelector<HTMLFormElement>('#setup-form')!.requestSubmit();
    // The start is under way (its button is busy) and waits for the sign-in code: nothing has gone out.
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('#start')!.disabled).toBe(true));
    expect(sent).toEqual([]);
    signIn.load();
    await vi.waitFor(() => expect(sent.find((s) => s.call === 'start')?.who?.session).toBe('good.session.token'));
  });

  it('the panel’s events reach the game: a sign-in asks for the merge, Delete my account forgets with `deleting`', async () => {
    const { api, sent } = recorded();
    const signIn = lateSignIn('good.session.token');
    const booted = mount(api, signIn);
    signIn.load();
    await booted.signIn();
    signIn.hooks()!.onChange(true, true);
    await vi.waitFor(() => expect(sent.some((s) => s.call === 'me' && s.who?.session === 'good.session.token')).toBe(true));
    const session = sessionSignedIn(1);
    expect(await signIn.hooks()!.forgetGameData(session)).toBe('removed');
    expect(sent.at(-1)).toMatchObject({ call: 'forget', who: { session }, deleting: true });
  });

  it('tells the game the state the page opened in, so a page that opens signed out undoes nothing it should not', async () => {
    const { api } = recorded();
    const signIn = lateSignIn(null);
    const booted = mount(api, signIn);
    const local = localState(localStorage);
    local.setName('Kept');
    signIn.load();
    await booted.signIn();
    // Nobody was signed in here: opening signed out keeps the name.
    signIn.hooks()!.onChange(false, true);
    await vi.waitFor(() => expect(local.name()).toBe('Kept'));
    // A sign-out seen while the page is open always clears it.
    signIn.hooks()!.onChange(false, false);
    await vi.waitFor(() => expect(local.name()).toBeNull());
  });

  it('loads no sign-in code while sign-in is off, and every request goes as the device', async () => {
    const { api, sent } = recorded();
    const signIn = lateSignIn('good.session.token');
    const booted = mount(api, signIn, false);
    expect(signIn.loadSignIn).not.toHaveBeenCalled();
    expect(await booted.signIn()).toBeNull();
    document.querySelector<HTMLFormElement>('#setup-form')!.requestSubmit();
    await vi.waitFor(() => expect(sent.find((s) => s.call === 'start')?.who?.session).toBeNull());
  });

  it('mentions sign-in in Forget me only once its controls are drawn', async () => {
    for (const drawn of [true, false]) {
      const { api } = recorded();
      const signIn = lateSignIn(null, drawn);
      const booted = mount(api, signIn);
      signIn.load();
      await booted.signIn();
      document.querySelector<HTMLButtonElement>('#forget')!.click();
      document.querySelector<HTMLButtonElement>('#forget-yes')!.click();
      const status = document.querySelector('#forget-status')!;
      await vi.waitFor(() => expect(status.textContent).toMatch(/^Nothing was stored/));
      expect(status.textContent!.includes('sign in and choose Forget me again')).toBe(drawn);
    }
  });

  it('main.ts hands boot the real parts and nothing else', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    expect(main).toMatch(/signInEnabled: SIGN_IN_ENABLED,/);
    expect(main).toMatch(/import\('\.\/signin'\), import\('\.\/lib\/auth'\), import\('\.\/lib\/supabase'\)/);
    expect(main).not.toMatch(/mountApp|session:/);
  });
});
