// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MERGE_RETRY_MS, mountApp, rankText, streakBand, type AppDeps } from '../src/app';
import { ApiError, httpApi, type Api } from '../src/lib/api';
import { localState } from '../src/lib/local';
import { answerOf, handle, harness, type Harness } from './helpers';

const page = readFileSync('index.html', 'utf8');
const body = page.slice(page.indexOf('<body>') + '<body>'.length, page.indexOf('</body>'));

function routed(h: Harness): Api {
  return httpApi((async (url: RequestInfo | URL, init?: RequestInit) => handle(new Request(`http://localhost${String(url)}`, init), h.deps)) as typeof fetch);
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const visible = (id: string) => !$(id).hidden;
const text = (id: string) => $(id).textContent ?? '';
const click = (id: string) => $(id).click();
const submit = (id: string) => $<HTMLFormElement>(id).requestSubmit();
const settle = () => vi.waitFor(() => expect($<HTMLButtonElement>('give-up').disabled || $<HTMLButtonElement>('start').disabled).toBe(false));

function setup(over: Partial<AppDeps> = {}, h = harness()) {
  localStorage.clear();
  document.body.innerHTML = body;
  const events: [string, Record<string, string | number> | undefined][] = [];
  const local = localState(localStorage);
  const app = mountApp(document, { api: routed(h), local, track: (n, p) => void events.push([n, p]), ...over });
  return { h, app, local, events };
}

async function startGame(deck: 'sayings' | 'texts', style: 'type' | 'pick') {
  (document.querySelector(`input[name=deck][value=${deck}]`) as HTMLInputElement).checked = true;
  (document.querySelector(`input[name=style][value=${style}]`) as HTMLInputElement).checked = true;
  submit('setup-form');
  await vi.waitFor(() => expect(visible('play')).toBe(true));
  await vi.waitFor(() => expect(text('mess')).not.toBe(''));
}

async function guess(value: string) {
  $<HTMLInputElement>('guess').value = value;
  submit('type-form');
  await settle();
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('helpers', () => {
  it('bands streaks for analytics', () => {
    expect([0, 1, 4, 5, 11, 12, 24, 25].map(streakBand)).toEqual(['0', '1-4', '1-4', '5-11', '5-11', '12-24', '12-24', '25+']);
  });

  it('says where the player landed', () => {
    expect(rankText({ name: 'Ada', rank: 3, weekRank: 1, best: 5, streak: 5 })).toBe('On the board as Ada: #3 all time, #1 this week.');
    expect(rankText({ name: 'Ada', rank: null, weekRank: 2, best: 5, streak: 5 })).toBe('On the board as Ada: #2 this week.');
    expect(rankText({ name: 'Ada', rank: null, weekRank: null, best: 5, streak: 1 })).toBe('Saved as Ada. Your best here is 5; not in the top 20 yet.');
  });

  it('refuses a page missing one of its parts', () => {
    document.body.innerHTML = '<div></div>';
    expect(() => mountApp(document, { api: {} as Api, local: localState(null) })).toThrow('index.html is missing #setup');
  });
});

describe('the game page', () => {
  it('shows an empty board until someone plays', async () => {
    const { app } = setup();
    await app.boardReady();
    expect(text('board-status')).toBe('No streaks yet. Be the first!');
    expect(visible('setup')).toBe(true);
    expect(visible('play')).toBe(false);
  });

  it('Type it: right, close, right, wrong, then a name on the board', async () => {
    const { local, events } = setup();
    await startGame('sayings', 'type');
    expect(text('play-title')).toBe('Sayings · Type it');
    expect(text('words')).toBe('11 words');
    expect(document.activeElement).toBe($('guess'));

    submit('type-form');
    expect(text('feedback')).toBe('Type your guess first.');

    await guess(answerOf(text('mess')).toLowerCase());
    expect(text('streak')).toBe('1');
    expect(text('feedback')).toMatch(/^Right! It was “/);

    const next = answerOf(text('mess'));
    await guess(`${next}x`);
    expect(text('feedback')).toBe('So close! Check the spelling and try once more.');
    await guess(next);
    expect(text('streak')).toBe('2');

    const missed = answerOf(text('mess'));
    await guess('not even close');
    await vi.waitFor(() => expect(visible('over')).toBe(true));
    expect(text('over-title')).toBe('Streak over');
    expect(text('over-answer')).toBe(missed);
    expect(text('over-streak')).toBe('Your streak: 2. Best here: 2.');
    expect(document.activeElement).toBe($('over-title'));
    expect(visible('name-form')).toBe(true);

    $<HTMLInputElement>('name').value = 'A';
    submit('name-form');
    expect(text('name-status')).toMatch(/at least 2 characters/);

    $<HTMLInputElement>('name').value = 'Ada';
    submit('name-form');
    await vi.waitFor(() => expect(text('name-status')).toBe('On the board as Ada: #1 all time, #1 this week.'));
    expect(visible('name-form')).toBe(false);
    expect(local.name()).toBe('Ada');
    expect(local.best('sayings-type')).toBe(2);
    const row = $('board-body').querySelector('tr')!;
    expect(row.className).toBe('me');
    expect(row.textContent).toBe('1Ada2');
    expect(events.map((e) => e[0])).toEqual(['start', 'end', 'score']);
    expect(events[1][1]).toEqual({ mode: 'sayings-type', streak: '1-4', perfect: 0 });
  });

  it('puts the next run on the board under the saved name, without asking', async () => {
    const { local } = setup();
    local.setName('Ada');
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/^On the board as Ada/));
    expect(visible('name-form')).toBe(false);

    click('again');
    await vi.waitFor(() => expect(visible('play')).toBe(true));
    expect(text('streak')).toBe('0');
  });

  it('asks for another name when the saved one is taken', async () => {
    const h = harness();
    const first = setup({}, h);
    first.local.setName('Ada');
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board/));

    // Another device on the same server.
    const second = setup({}, h);
    second.local.setName('Ada');
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toBe('Someone else has that name. Please choose another.'));
    expect(visible('name-form')).toBe(true);
    expect($<HTMLInputElement>('name').value).toBe('Ada');
  });

  it('Pick it: the right button wins; solving the whole deck is a perfect run', async () => {
    const { events } = setup();
    await startGame('texts', 'pick');
    expect(visible('type-form')).toBe(false);
    const buttons = [...$('choices').querySelectorAll('button')];
    expect(buttons).toHaveLength(4);
    expect(document.activeElement).toBe(buttons[0]);
    buttons.find((b) => b.textContent === answerOf(text('mess')))!.click();
    await vi.waitFor(() => expect(visible('over')).toBe(true));
    expect(text('over-title')).toBe('Perfect run! You solved every sentence.');
    expect($('over-mess').parentElement!.hidden).toBe(true);
    expect(events[1][1]).toMatchObject({ perfect: 1 });
  });

  it('a wrong pick ends the run', async () => {
    setup();
    await startGame('sayings', 'pick');
    const right = answerOf(text('mess'));
    [...$('choices').querySelectorAll('button')].find((b) => b.textContent !== right)!.click();
    await vi.waitFor(() => expect(visible('over')).toBe(true));
    expect(text('over-answer')).toBe(right);
    expect(text('name-status')).toBe('Solve at least one sentence to get on the board.');
  });

  it('remembers the last game for next time, and Change game goes back to the choice', async () => {
    setup();
    await startGame('texts', 'type');
    click('give-up');
    await vi.waitFor(() => expect(visible('over')).toBe(true));
    expect($<HTMLSelectElement>('board-mode').value).toBe('texts-type');
    click('change');
    expect(visible('setup')).toBe(true);
    expect((document.querySelector('input[name=deck][value=texts]') as HTMLInputElement).checked).toBe(true);
    expect(localStorage.getItem('acm:mode')).toBe('texts-type');
  });

  it('says so in plain words when a game cannot start or an answer cannot be sent', async () => {
    const h = harness();
    const api = routed(h);
    setup({ api: { ...api, start: async () => Promise.reject(new ApiError(429, 'slow-down', 'Take a short break.')) } }, h);
    submit('setup-form');
    await vi.waitFor(() => expect(text('setup-error')).toBe('Take a short break.'));
    expect(visible('setup-error')).toBe(true);

    setup({ api: { ...api, guess: async () => Promise.reject(new Error('boom')) } }, h);
    await startGame('sayings', 'type');
    await guess('anything');
    expect(text('feedback')).toBe('Something went wrong. Please try again.');
    expect(visible('play')).toBe(true);
  });

  it('switches boards by game and period, and ignores a slow, older answer', async () => {
    const h = harness();
    const api = routed(h);
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => (release = r));
    const calls: string[] = [];
    const { app } = setup(
      {
        api: {
          ...api,
          board: async (mode, period) => {
            calls.push(`${mode}/${period}`);
            if (calls.length === 2) await slow;
            return api.board(mode, period);
          },
        },
      },
      h,
    );
    await app.boardReady();
    $<HTMLSelectElement>('board-mode').value = 'texts-pick';
    $('board-mode').dispatchEvent(new Event('change'));
    click('period-week');
    expect($('period-week').getAttribute('aria-pressed')).toBe('true');
    expect($('period-all').getAttribute('aria-pressed')).toBe('false');
    await app.boardReady();
    expect(text('board-status')).toBe('No streaks this week yet. Be the first!');
    expect(text('board-caption')).toBe('Best streaks, Texts · Pick it, this week');
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(text('board-caption')).toBe('Best streaks, Texts · Pick it, this week');
    expect(calls).toEqual(['sayings-type/all', 'texts-pick/all', 'texts-pick/week']);
    click('period-all');
    await app.boardReady();
  });

  it('shows a board error in plain words', async () => {
    const h = harness();
    const { app } = setup({ api: { ...routed(h), board: async () => Promise.reject(new ApiError(503, 'store', 'Storage is down.')) } }, h);
    await app.boardReady();
    expect(text('board-status')).toBe('The leaderboard couldn’t load. Storage is down.');
  });

  it('Forget me asks first, then clears the device and the boards', async () => {
    const { local, app } = setup();
    local.setName('Ada');
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board/));

    click('forget');
    expect(visible('forget-confirm')).toBe(true);
    expect(document.activeElement).toBe($('forget-no'));
    click('forget-no');
    expect(visible('forget-confirm')).toBe(false);

    click('forget');
    click('forget-yes');
    await vi.waitFor(() => expect(text('forget-status')).toMatch(/^Done\./));
    expect(local.name()).toBeNull();
    await app.boardReady();
    expect(text('board-status')).toBe('No streaks yet. Be the first!');
  });

  it('Download my data saves everything stored: name, streaks, dates, sentences shown and board entries (AM.14)', async () => {
    const files: [string, string][] = [];
    const { local } = setup({ download: (f, t) => void files.push([f, t]) });
    click('export');
    await vi.waitFor(() => expect(text('forget-status')).toBe('Downloaded. Nothing is stored for you yet.'));
    expect(JSON.parse(files[0][1])).toMatchObject({ player: 'this browser', name: null, bestStreaks: {}, boardEntries: [] });

    local.setName('Ada');
    await startGame('texts', 'type');
    await guess(answerOf(text('mess')));
    await vi.waitFor(() => expect(visible('over')).toBe(true));
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board/));
    click('export');
    await vi.waitFor(() => expect(text('forget-status')).toBe('Downloaded: everything stored for you.'));
    expect(files[1][0]).toBe('autocomplete-mess-my-data.json');
    expect(JSON.parse(files[1][1])).toMatchObject({
      name: 'Ada',
      bestStreaks: { 'Texts · Type it': 1 },
      recordMadeAt: '2026-12-21T12:00:00.000Z',
      sentencesShown: { 'Texts · Type it': { count: 1, ids: ['t1'] } },
      boardEntries: [
        { game: 'Texts · Type it', board: 'all time', name: 'Ada', streak: 1, place: 1 },
        { game: 'Texts · Type it', board: 'week 2026-W52', name: 'Ada', streak: 1, place: 1 },
      ],
    });
  });

  it('says so when the data cannot be fetched, and saves with a link by default', async () => {
    const h = harness();
    setup({ api: { ...routed(h), mine: async () => Promise.reject(new ApiError(503, 'store', 'Storage is down.')) } }, h);
    click('export');
    await vi.waitFor(() => expect(text('forget-status')).toBe('Storage is down.'));
    // The default saver: a temporary link to a blob.
    setup({}, h);
    const created = vi.fn(() => 'blob:x');
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    click('export');
    await vi.waitFor(() => expect(clicked).toHaveBeenCalled());
    expect(created).toHaveBeenCalled();
  });

  it('says so when Forget me finds nothing stored for this browser (AM.11)', async () => {
    setup();
    click('forget');
    click('forget-yes');
    await vi.waitFor(() => expect(text('forget-status')).toMatch(/^Nothing was stored for this browser/));
    expect(text('forget-status')).toMatch(/another device or browser/);
  });

  it('Forget me during a game ends it, and the board is fetched past any cached copy (AM.12, AM.7)', async () => {
    const h = harness();
    const asked: RequestInit[] = [];
    const api = httpApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).startsWith('/api/board')) asked.push(init ?? {});
      return handle(new Request(`http://localhost${String(url)}`, init), h.deps);
    }) as typeof fetch);
    setup({ api }, h);
    await startGame('sayings', 'type');
    expect(await h.kv.keys('run/')).toHaveLength(1);
    click('forget');
    click('forget-yes');
    // Only a record of sentences shown was stored: the page says so, and that a name from elsewhere stays.
    await vi.waitFor(() => expect(text('forget-status')).toMatch(/^This browser had no name on the board\. Its record of sentences shown is removed/));
    expect(await h.kv.keys('run/')).toEqual([]);
    expect(await h.kv.keys('seen/')).toEqual([]);
    expect(visible('setup')).toBe(true);
    expect(visible('play')).toBe(false);
    // The board came back with the answer: no GET that an edge copy could answer.
    expect(asked).toHaveLength(1);
    expect(text('board-status')).toBe('No streaks yet. Be the first!');
  });

  it('after Forget me, fetches the board past any cached copy when the answer has none', async () => {
    const h = harness();
    const asked: RequestInit[] = [];
    const real = routed(h);
    const api = httpApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).startsWith('/api/board')) asked.push(init ?? {});
      return handle(new Request(`http://localhost${String(url)}`, init), h.deps);
    }) as typeof fetch);
    setup({ api: { ...api, forget: async (who) => ({ ...(await real.forget(who)), board: undefined }) } }, h);
    click('forget');
    click('forget-yes');
    await vi.waitFor(() => expect(asked.at(-1)?.cache).toBe('no-store'));
    expect(asked[0]?.cache).toBeUndefined();
  });

  it('keeps the confirmation open when forgetting fails', async () => {
    const h = harness();
    setup({ api: { ...routed(h), forget: async () => Promise.reject(new ApiError(0, 'offline', 'No connection.')) } }, h);
    click('forget');
    click('forget-yes');
    await vi.waitFor(() => expect(text('forget-status')).toBe('No connection.'));
    expect(visible('forget-confirm')).toBe(true);
  });

  it('on sign-in, takes the account’s name and streaks; on sign-out, starts the device afresh', async () => {
    const h = harness();
    let session: string | null = null;
    const { app, local } = setup({ session: async () => session }, h);
    local.setName('Ada');
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Ada/));

    session = 'good.session.token';
    await app.signedInChanged(true);
    expect(local.name()).toBe('Ada');
    expect(local.best('sayings-type')).toBe(2);
    // The account now holds what the device had.
    expect((await h.call('POST', '/api/me', { token: local.token() })).body).toEqual({ name: null, best: {} });

    session = null;
    await app.signedInChanged(false);
    expect(local.name()).toBeNull();
    expect(local.best('sayings-type')).toBe(0);
  });

  it('on sign-in with an account that has no name yet, asks for one at the next score', async () => {
    const h = harness();
    const { app, local } = setup({ session: async () => 'good.session.token' }, h);
    local.setName('Stale');
    await app.signedInChanged(true);
    expect(local.name()).toBeNull();
    // A failing check keeps what the device knows.
    const broken = setup({ session: async () => 'down.session.token', wait: async () => {} }, h);
    broken.local.setName('Kept');
    await broken.app.signedInChanged(true);
    expect(broken.local.name()).toBe('Kept');
  });

  // Review of main, AM.10.
  it('tries the merge again when it fails at sign-in, and then lets sign-out start afresh', async () => {
    const h = harness();
    const real = routed(h);
    let fails = 1;
    const waits: number[] = [];
    const { app, local } = setup(
      {
        api: { ...real, me: async (who) => (fails-- > 0 ? Promise.reject(new ApiError(503, 'auth-unavailable', 'down')) : real.me(who)) },
        session: async () => 'good.session.token',
        wait: async (ms) => void waits.push(ms),
      },
      h,
    );
    const token = local.token();
    await app.signedInChanged(true);
    expect(waits).toEqual([MERGE_RETRY_MS[0]]);
    await app.signedInChanged(false);
    expect(local.token()).not.toBe(token);
  });

  it('keeps the device’s code at sign-out when the merge never succeeded, so nothing is stranded', async () => {
    const h = harness();
    const { app, local } = setup({ session: async () => 'down.session.token', wait: async () => {} }, h);
    local.setName('Ada');
    const token = local.token();
    await app.signedInChanged(true);
    await app.signedInChanged(false);
    expect(local.token()).toBe(token);
    expect(local.name()).toBe('Ada');
  });

  it('sends the HintWise session with the score when signed in', async () => {
    const h = harness();
    setup({ session: async () => 'good.session.token' }, h);
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(visible('name-form')).toBe(true));
    $<HTMLInputElement>('name').value = 'Signed In';
    submit('name-form');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Signed In/));
    const me = await h.call('POST', '/api/me', { token: 'Z'.repeat(43) }, { authorization: 'Bearer good.session.token' });
    expect(me.body.name).toBe('Signed In');
  });
});
