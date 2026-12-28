// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MERGE_RETRY_MS, mountApp, rankText, streakBand, type AppDeps } from '../src/app';
import { ApiError, httpApi, type Api } from '../src/lib/api';
import { localState } from '../src/lib/local';
import { answerOf, handle, harness, sessionSignedIn, TOKEN_B, type Harness } from './helpers';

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
      lastGameOnBoardAt: '2026-12-21T12:00:00.000Z',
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

  it('keeps the device’s code at sign-out when the merge never succeeded, so nothing is stranded; the name and streaks go (AM.40)', async () => {
    const h = harness();
    const { app, local } = setup({ session: async () => 'down.session.token', wait: async () => {} }, h);
    local.setName('Ada');
    local.setBest('sayings-type', 3);
    const token = local.token();
    await app.signedInChanged(true);
    await app.signedInChanged(false);
    expect(local.token()).toBe(token);
    expect(local.name()).toBeNull();
    expect(local.best('sayings-type')).toBe(0);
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

describe('sign-in review, round 1, on the page (AM.40, AM.41, AM.42, AM.44)', () => {
  const GOOD = 'good.session.token';
  const meDown: Api['me'] = async () => Promise.reject(new ApiError(503, 'auth-unavailable', 'down'));

  /** The device plays signed out and goes on the board as `name`. */
  async function deviceOnBoard(local: ReturnType<typeof localState>, name: string) {
    local.setName(name);
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toMatch(new RegExp(`On the board as ${name}`)));
  }

  async function finishOne() {
    await startGame('texts', 'type');
    await guess(answerOf(text('mess')));
    await vi.waitFor(() => expect(visible('over')).toBe(true));
  }

  it('point 1: after three failed merges, a signed-in game still lets sign-out start afresh', async () => {
    const h = harness();
    const real = routed(h);
    let session: string | null = null;
    const { app, local } = setup({ api: { ...real, me: meDown }, session: async () => session, wait: async () => {} }, h);
    await deviceOnBoard(local, 'Ada');
    session = GOOD;
    await app.signedInChanged(true);
    expect(local.merged()).toBe(false);
    const token = local.token();
    await finishOne(); // the start moved the device's records to the account
    expect(local.merged()).toBe(true);
    session = null;
    await app.signedInChanged(false);
    expect(local.token()).not.toBe(token);
    expect(local.name()).toBeNull();
  });

  it('point 3: an account is not renamed unasked when the merge failed; the name form is shown instead', async () => {
    const h = harness();
    const real = routed(h);
    let meWorks = false;
    let session: string | null = null;
    const { app, local } = setup({ api: { ...real, me: async (who) => (meWorks ? real.me(who) : meDown(who)) }, session: async () => session, wait: async () => {} }, h);
    // The account "Zed", from another browser.
    const zed = await real.start('sayings-type', { token: TOKEN_B, session: GOOD });
    await real.guess(zed.runId, answerOf(zed.puzzle.mess));
    await real.giveUp(zed.runId);
    await real.score(zed.runId, 'Zed', { token: TOKEN_B, session: GOOD });
    await deviceOnBoard(local, 'Ada');
    session = GOOD;
    await app.signedInChanged(true);
    await finishOne();
    await vi.waitFor(() => expect(visible('name-form')).toBe(true));
    expect(text('name-status')).toBe('');
    expect((await real.me({ token: TOKEN_B, session: GOOD })).name).toBe('Zed');
    // Once the server answers, the account's own name goes with the next score.
    meWorks = true;
    await finishOne();
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Zed/));
    expect(local.name()).toBe('Zed');
  });

  it('point 2: Delete my account clears the browser’s name, streaks and code, and redraws the board', async () => {
    const h = harness();
    let session: string | null = null;
    const { app, local } = setup({ session: async () => session }, h);
    await deviceOnBoard(local, 'Ada');
    session = GOOD;
    const token = local.token();
    expect(await app.forgetForDeletion(sessionSignedIn(20))).toBe('reauth');
    expect(local.name()).toBe('Ada');
    expect(await app.forgetForDeletion(sessionSignedIn(1))).toBe('removed');
    expect(local.name()).toBeNull();
    expect(local.best('sayings-type')).toBe(0);
    expect(local.token()).not.toBe(token);
    await vi.waitFor(() => expect(text('board-status')).toBe('No streaks yet. Be the first!'));
  });

  it('point 2: Delete my account during a game ends it, and a failure is thrown for the panel to report', async () => {
    const h = harness();
    const real = routed(h);
    const { app } = setup({ session: async () => GOOD }, h);
    await startGame('sayings', 'type');
    expect(await app.forgetForDeletion(sessionSignedIn(1))).toBe('removed');
    expect(visible('setup')).toBe(true);
    const broken = setup({ api: { ...real, forget: async () => Promise.reject(new ApiError(503, 'store', 'down')) }, session: async () => GOOD }, h);
    await expect(broken.app.forgetForDeletion(sessionSignedIn(1))).rejects.toThrow('down');
  });

  it('point 4: Download my data, signed in before any merge, tries the move first', async () => {
    const h = harness();
    const real = routed(h);
    let fails = 3;
    let session: string | null = null;
    const files: string[] = [];
    const { app, local } = setup(
      { api: { ...real, me: async (who) => (fails-- > 0 ? meDown(who) : real.me(who)) }, session: async () => session, wait: async () => {}, download: (_f, t) => void files.push(t) },
      h,
    );
    await deviceOnBoard(local, 'Ada');
    session = GOOD;
    await app.signedInChanged(true);
    expect(local.merged()).toBe(false);
    click('export');
    await vi.waitFor(() => expect(files).toHaveLength(1));
    expect(JSON.parse(files[0])).toMatchObject({ player: 'your HintWise account', name: 'Ada', movedToAccount: { at: '2026-12-21T12:00:00.000Z' } });
  });

  it('point 5: a start that falls back to the device keeps the code at sign-out', async () => {
    const h = harness();
    let session: string | null = GOOD;
    const { app, local } = setup({ session: async () => session, wait: async () => {} }, h);
    await app.signedInChanged(true);
    expect(local.merged()).toBe(true);
    session = 'down.session.token';
    await startGame('sayings', 'type');
    expect(local.merged()).toBe(false);
    const token = local.token();
    session = null;
    await app.signedInChanged(false);
    expect(local.token()).toBe(token);
  });

  it('a page that opens signed out after a session ended while it was closed starts afresh; otherwise it keeps all', async () => {
    const h = harness();
    const { app, local } = setup({}, h);
    local.setName('Ada');
    const token = local.token();
    await app.signedInChanged(false, true);
    expect(local.name()).toBe('Ada');
    expect(local.token()).toBe(token);
    local.setSignedIn(true);
    local.setMerged(true);
    await app.signedInChanged(false, true);
    expect(local.name()).toBeNull();
    expect(local.token()).not.toBe(token);
    expect(local.signedIn()).toBe(false);
  });

  it('AM.41: sign-out ends the game on screen and clears the last person’s result', async () => {
    const h = harness();
    let session: string | null = GOOD;
    const { app } = setup({ session: async () => session }, h);
    await app.signedInChanged(true);
    await startGame('sayings', 'type');
    session = null;
    await app.signedInChanged(false);
    expect(visible('setup')).toBe(true);
    expect(visible('play')).toBe(false);
    expect(text('mess')).toBe('');
    // A finished game's screen too.
    session = GOOD;
    await app.signedInChanged(true);
    await finishOne();
    $<HTMLInputElement>('name').value = 'Person A';
    submit('name-form');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Person A/));
    session = null;
    await app.signedInChanged(false);
    expect(visible('over')).toBe(false);
    expect(text('name-status')).toBe('');
    expect(text('over-answer')).toBe('');
  });

  it('AM.41: the merge’s retries stop at sign-out, and a late answer is not taken for the next person', async () => {
    const h = harness();
    const real = routed(h);
    let release: (() => void) | null = null;
    let calls = 0;
    let session: string | null = GOOD;
    const { app, local } = setup(
      {
        api: { ...real, me: async (who) => (++calls === 1 ? meDown(who) : real.me(who)) },
        session: async () => session,
        wait: () => new Promise<void>((r) => (release = r)),
      },
      h,
    );
    const signingIn = app.signedInChanged(true);
    await vi.waitFor(() => expect(release).not.toBeNull());
    expect(calls).toBe(1);
    session = null;
    await app.signedInChanged(false);
    release!();
    await signingIn;
    expect(calls).toBe(1);
    expect(local.merged()).toBe(false);

    // An answer that arrives after the sign-out is dropped.
    let answer: ((v: { name: string; best: object }) => void) | null = null;
    const late = setup({ api: { ...real, me: () => new Promise((r) => (answer = r as typeof answer)) }, session: async () => GOOD }, h);
    const pending = late.app.signedInChanged(true);
    await vi.waitFor(() => expect(answer).not.toBeNull());
    await late.app.signedInChanged(false);
    answer!({ name: 'Somebody', best: {} });
    await pending;
    expect(late.local.name()).toBeNull();
    expect(late.local.merged()).toBe(false);
  });

  it('AM.42: Forget me signed out says a name put on the board signed in needs a sign-in, where sign-in is offered', async () => {
    for (const [offered, session, says] of [
      [true, null, true],
      [false, null, false],
      [true, GOOD, false],
    ] as const) {
      setup({ signInOffered: () => offered, session: async () => session });
      click('forget');
      click('forget-yes');
      await vi.waitFor(() => expect(text('forget-status')).toMatch(/Nothing was stored|no name on the board|^Done/));
      expect(text('forget-status').includes('If you played signed in, sign in and choose Forget me again.')).toBe(says);
    }
  });
});

describe('sign-in review of the follow-ups, round 1 (AM.45, AM.46, AM.47, AM.48)', () => {
  const GOOD = 'good.session.token';
  const meDown: Api['me'] = async () => Promise.reject(new ApiError(503, 'auth-unavailable', 'down'));

  /** One right answer and a give-up, then the name form or the saved name. */
  async function oneGame() {
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(visible('over')).toBe(true));
  }

  async function addName(name: string) {
    await vi.waitFor(() => expect(visible('name-form')).toBe(true));
    $<HTMLInputElement>('name').value = name;
    submit('name-form');
  }

  /** Signed in and merged, "Ada" on the board under the account; then the session cannot be read (no sign-out is seen) and "Ada Two" goes on under the browser. */
  async function playWhileSessionUnreadable() {
    const h = harness();
    let session: string | null = GOOD;
    const ctx = setup({ session: async () => session, wait: async () => {} }, h);
    await ctx.app.signedInChanged(true);
    await oneGame();
    await addName('Ada');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Ada/));
    session = null;
    click('again');
    await vi.waitFor(() => expect(visible('play')).toBe(true));
    await vi.waitFor(() => expect(text('mess')).not.toBe(''));
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/Someone else has that name/));
    await addName('Ada Two');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Ada Two/));
    return { ...ctx, h };
  }

  const boardNames = async (h: Harness) => ((await h.call('GET', '/api/board?mode=sayings-type')).body.entries as { name: string }[]).map((e) => e.name);

  it('AM.45, sign-out: a game played while the session could not be read keeps the browser’s code, so its name can be removed', async () => {
    const { app, local, h } = await playWhileSessionUnreadable();
    expect(local.merged()).toBe(false);
    const code = local.token();
    await app.signedInChanged(false);
    expect(local.token()).toBe(code);
    // Signed out, the browser's own Forget me reaches "Ada Two".
    await h.call('POST', '/api/forget', { token: code });
    expect(await boardNames(h)).toEqual(['Ada']);
  });

  it('AM.45, reload: a page that opens without a readable session keeps that code too', async () => {
    const { local, h } = await playWhileSessionUnreadable();
    const code = local.token();
    // A new page on the same storage; the sign-in code finds no session it can use, and no sign-out is seen.
    document.body.innerHTML = body;
    const again = mountApp(document, { api: routed(h), local: localState(localStorage), session: async () => null });
    await again.signedInChanged(false, true);
    expect(localState(localStorage).token()).toBe(code);
    await h.call('POST', '/api/forget', { token: code });
    expect(await boardNames(h)).toEqual(['Ada']);
  });

  it('AM.45: a start alone sent without a session marks the code as holding records', async () => {
    const h = harness();
    let session: string | null = GOOD;
    const { app, local } = setup({ session: async () => session, wait: async () => {} }, h);
    await app.signedInChanged(true);
    expect(local.merged()).toBe(true);
    session = null;
    await startGame('sayings', 'type'); // its sentence joins this browser's record
    await guess(answerOf(text('mess')));
    expect(local.merged()).toBe(false);
    const code = local.token();
    await app.signedInChanged(false);
    expect(local.token()).toBe(code);
  });

  it('AM.45: a score alone sent without a session marks the code as holding records', async () => {
    const h = harness();
    let session: string | null = null;
    const { app, local } = setup({ session: async () => session, wait: async () => {} }, h);
    await startGame('sayings', 'type'); // begun signed out: the browser's game
    await guess(answerOf(text('mess')));
    session = GOOD;
    await app.signedInChanged(true); // the merge moves the browser's records
    expect(local.merged()).toBe(true);
    session = null; // the session can no longer be read
    click('give-up');
    await addName('Device Name');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Device Name/));
    expect(local.merged()).toBe(false);
    const code = local.token();
    await app.signedInChanged(false);
    expect(local.token()).toBe(code);
  });

  it('AM.45: the merge takes no answer sent without a session', async () => {
    const h = harness();
    const real = routed(h);
    const asked: (string | null)[] = [];
    let session: string | null = null;
    const { app, local } = setup({ api: { ...real, me: (who) => (asked.push(who.session), real.me(who)) }, session: async () => session, wait: async () => {} }, h);
    await app.signedInChanged(true);
    expect(asked).toEqual([]);
    expect(local.merged()).toBe(false);
    session = GOOD;
    await app.signedInChanged(true);
    expect(asked).toEqual([GOOD]);
    expect(local.merged()).toBe(true);
  });

  /** An Api whose `call` waits until the test releases it, after it has reached the server. */
  function holding<K extends 'start' | 'giveUp' | 'score'>(real: Api, key: K) {
    let release: (() => void) | null = null;
    const held = (async (...args: unknown[]) => {
      const r = await (real[key] as (...a: unknown[]) => Promise<unknown>)(...args);
      await new Promise<void>((res) => (release = res));
      return r;
    }) as Api[K];
    return { held, release: () => release?.(), reached: () => release !== null };
  }

  it('AM.46: a start in flight at sign-out is dropped', async () => {
    const h = harness();
    const real = routed(h);
    const start = holding(real, 'start');
    let session: string | null = GOOD;
    const { app, local } = setup({ api: { ...real, start: start.held }, session: async () => session }, h);
    await app.signedInChanged(true);
    submit('setup-form');
    await vi.waitFor(() => expect(start.reached()).toBe(true));
    session = null;
    await app.signedInChanged(false);
    start.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(visible('play')).toBe(false);
    expect(visible('setup')).toBe(true);
    expect(local.merged()).toBe(false);
  });

  it('AM.46: a give-up in flight at sign-out does not bring back the last person’s result', async () => {
    const h = harness();
    const real = routed(h);
    const giveUp = holding(real, 'giveUp');
    let session: string | null = GOOD;
    const { app } = setup({ api: { ...real, giveUp: giveUp.held }, session: async () => session }, h);
    await app.signedInChanged(true);
    await startGame('sayings', 'type');
    click('give-up');
    await vi.waitFor(() => expect(giveUp.reached()).toBe(true));
    session = null;
    await app.signedInChanged(false);
    giveUp.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(visible('over')).toBe(false);
    expect(text('over-answer')).toBe('');
  });

  it('AM.46: a score in flight at sign-out leaves no name, streak or result behind', async () => {
    const h = harness();
    const real = routed(h);
    const score = holding(real, 'score');
    let session: string | null = GOOD;
    const { app, local } = setup({ api: { ...real, score: score.held }, session: async () => session }, h);
    await app.signedInChanged(true);
    await oneGame();
    await addName('Person A');
    await vi.waitFor(() => expect(score.reached()).toBe(true));
    session = null;
    await app.signedInChanged(false);
    score.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(local.name()).toBeNull();
    expect(local.best('sayings-type')).toBe(0);
    expect(text('name-status')).toBe('');
    // The name box is empty for the next person (AM.46, point 4).
    expect($<HTMLInputElement>('name').value).toBe('');
  });

  it('AM.46: the code is read after the session, so a page that starts afresh while sign-in loads sends the new code', async () => {
    const h = harness();
    const real = routed(h);
    const sent: string[] = [];
    let app: ReturnType<typeof mountApp> | null = null;
    localStorage.clear();
    const local = localState(localStorage);
    local.setSignedIn(true);
    local.setMerged(true);
    const old = local.token();
    document.body.innerHTML = body;
    // The sign-in code answers "no session" and, in the same moment, reports the page opened signed out.
    app = mountApp(document, {
      api: { ...real, start: (mode, who) => (sent.push(who!.token), real.start(mode, who)) },
      local,
      session: async () => (await app!.signedInChanged(false, true), null),
    });
    submit('setup-form');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).not.toBe(old);
    expect(sent[0]).toBe(local.token());
    // And the game starts: the sign-out at opening came before the start was sent (AM.55).
    await vi.waitFor(() => expect(visible('play')).toBe(true));
  });

  it('AM.48: a signed-in score alone marks the browser merged, and the next sign-out then starts afresh', async () => {
    const h = harness();
    const real = routed(h);
    let session: string | null = 'down.session.token';
    const { app, local } = setup({ api: { ...real, me: meDown }, session: async () => session, wait: async () => {} }, h);
    await app.signedInChanged(true);
    await oneGame(); // the start could not check the sign-in: the device's
    expect(local.merged()).toBe(false);
    session = GOOD;
    await addName('Scored');
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Scored/));
    expect(local.merged()).toBe(true);
    const code = local.token();
    session = null;
    await app.signedInChanged(false);
    expect(local.token()).not.toBe(code);
  });

  it('AM.48: a sign-in marks someone signed in here, so a later page that opens signed out knows to start afresh', async () => {
    const h = harness();
    let session: string | null = GOOD;
    const { app, local } = setup({ session: async () => session }, h);
    await app.signedInChanged(true);
    expect(local.signedIn()).toBe(true);
    expect(local.merged()).toBe(true);
    local.setName('From the account');
    const code = local.token();
    session = null;
    document.body.innerHTML = body;
    const again = mountApp(document, { api: routed(h), local: localState(localStorage), session: async () => null });
    await again.signedInChanged(false, true);
    expect(localState(localStorage).name()).toBeNull();
    expect(localState(localStorage).token()).not.toBe(code);
  });

  it('AM.48: a sign-in clears what a signed-out Forget me marked, so a failed merge keeps the code at sign-out', async () => {
    const h = harness();
    const real = routed(h);
    let session: string | null = null;
    const { app, local } = setup({ api: { ...real, me: meDown }, session: async () => session, wait: async () => {} }, h);
    click('forget');
    click('forget-yes');
    await vi.waitFor(() => expect(text('forget-status')).toMatch(/Nothing was stored/));
    expect(local.merged()).toBe(true);
    session = GOOD;
    await app.signedInChanged(true);
    expect(local.merged()).toBe(false);
    const code = local.token();
    session = null;
    await app.signedInChanged(false);
    expect(local.token()).toBe(code);
  });

  it('AM.47: the "Done" answer signed out names a sign-in too, where sign-in is offered', async () => {
    const h = harness();
    const { local } = setup({ signInOffered: () => true, session: async () => null }, h);
    local.setName('Ada');
    await oneGame();
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Ada/));
    click('forget');
    click('forget-yes');
    await vi.waitFor(() => expect(text('forget-status')).toMatch(/^Done\./));
    expect(text('forget-status')).toContain('If you played signed in, sign in and choose Forget me again.');
  });
});

describe('the follow-ups review, round 2, on the page (AM.51, AM.55, AM.56, AM.57)', () => {
  const GOOD = 'good.session.token';

  /** An Api call that rejects only when the test says so, after it was sent. */
  function failingLater<K extends 'start' | 'giveUp' | 'score' | 'me'>(_key: K) {
    let fail: ((e: Error) => void) | null = null;
    const call = (() => new Promise((_r, reject) => (fail = reject))) as unknown as Api[K];
    return { call, fail: (e: Error) => fail?.(e), sent: () => fail !== null };
  }

  it('an error that answers a start, a guess or a score after a sign-out is not shown, and the name form does not come back', async () => {
    for (const key of ['start', 'giveUp', 'score'] as const) {
      const h = harness();
      const real = routed(h);
      const late = failingLater(key);
      let session: string | null = GOOD;
      const { app } = setup({ api: { ...real, [key]: late.call }, session: async () => session }, h);
      await app.signedInChanged(true);
      if (key !== 'start') {
        await startGame('sayings', 'type');
        await guess(answerOf(text('mess')));
      }
      if (key === 'start') submit('setup-form');
      if (key === 'giveUp') click('give-up');
      if (key === 'score') {
        click('give-up');
        await vi.waitFor(() => expect(visible('name-form')).toBe(true));
        $<HTMLInputElement>('name').value = 'Person A';
        submit('name-form');
      }
      await vi.waitFor(() => expect(late.sent()).toBe(true));
      session = null;
      await app.signedInChanged(false);
      late.fail(new ApiError(409, 'name-taken', 'Someone else has that name. Please choose another.'));
      await new Promise((r) => setTimeout(r, 0));
      expect(visible('setup'), key).toBe(true);
      expect(text('setup-error'), key).toBe('');
      expect(text('feedback'), key).toBe('');
      expect(visible('name-form'), key).toBe(false);
      expect($<HTMLInputElement>('name').value, key).toBe('');
    }
  });

  it('a finished game whose name check straddles a sign-out sends nothing', async () => {
    const h = harness();
    const real = routed(h);
    let release: (() => void) | null = null;
    let session: string | null = GOOD;
    let meCalls = 0;
    const scores: string[] = [];
    const { app, local } = setup(
      {
        api: {
          ...real,
          // The merge fails at sign-in; the try made when the game ends is held until the test releases it.
          me: async (who) => {
            if (++meCalls <= 3) throw new ApiError(503, 'auth-unavailable', 'down');
            await new Promise<void>((r) => (release = r));
            return real.me(who);
          },
          score: (id, name, who) => (scores.push(name), real.score(id, name, who)),
        },
        session: async () => session,
        wait: async () => {},
      },
      h,
    );
    local.setName('Saved');
    await app.signedInChanged(true);
    expect(local.name()).toBe('Saved');
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(release).not.toBeNull());
    session = null;
    await app.signedInChanged(false);
    release!();
    await new Promise((r) => setTimeout(r, 0));
    expect(scores).toEqual([]);
    expect(visible('name-form')).toBe(false);
  });

  it('a start or a score sent without a session clears the flag when it is sent, not when it is answered (AM.56)', async () => {
    const h = harness();
    const real = routed(h);
    let session: string | null = GOOD;
    const start = failingLater('start');
    const { app, local } = setup({ api: { ...real, start: start.call }, session: async () => session }, h);
    await app.signedInChanged(true);
    expect(local.merged()).toBe(true);
    session = null;
    submit('setup-form');
    await vi.waitFor(() => expect(start.sent()).toBe(true));
    expect(local.merged()).toBe(false);

    const g = harness();
    const realG = routed(g);
    const score = failingLater('score');
    let s2: string | null = null;
    const two = setup({ api: { ...realG, score: score.call }, session: async () => s2 }, g);
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    s2 = GOOD;
    await two.app.signedInChanged(true);
    expect(two.local.merged()).toBe(true);
    s2 = null;
    click('give-up');
    await vi.waitFor(() => expect(visible('name-form')).toBe(true));
    $<HTMLInputElement>('name').value = 'Lost Answer';
    submit('name-form');
    await vi.waitFor(() => expect(score.sent()).toBe(true));
    expect(two.local.merged()).toBe(false);
  });

  it('Download my data says when each game was last played (AM.51)', async () => {
    const files: string[] = [];
    setup({ download: (_f, t) => void files.push(t) });
    await startGame('texts', 'type');
    await guess(answerOf(text('mess')));
    click('export');
    await vi.waitFor(() => expect(files).toHaveLength(1));
    expect(JSON.parse(files[0]).sentencesShown['Texts · Type it']).toMatchObject({ count: 1, lastPlayedAt: '2026-12-21T12:00:00.000Z' });
  });
});

describe('the follow-ups review, round 4, on the page (AM.63, AM.65)', () => {
  it('Download my data counts a board entry left alone as stored, and gives when the name was taken', async () => {
    const h = harness();
    const files: string[] = [];
    const { local } = setup({ download: (_f, t) => void files.push(t) }, h);
    local.setName('Ada');
    await startGame('texts', 'type');
    await guess(answerOf(text('mess')));
    await vi.waitFor(() => expect(text('name-status')).toMatch(/On the board as Ada/));
    click('export');
    await vi.waitFor(() => expect(files).toHaveLength(1));
    expect(JSON.parse(files[0])).toMatchObject({ nameTakenAt: '2026-12-21T12:00:00.000Z' });
    // Only the entry is left: no record, no record of sentences.
    for (const k of [...(await h.kv.keys('player/')), ...(await h.kv.keys('seen/'))]) await h.kv.delete(k);
    click('export');
    await vi.waitFor(() => expect(files).toHaveLength(2));
    expect(JSON.parse(files[1]).boardEntries).toHaveLength(2);
    expect(text('forget-status')).toBe('Downloaded: everything stored for you.');
  });
});

describe('round 2 of #7, on the page (AM.73)', () => {
  it('offers no second send when the score answers that the player was forgotten in the meantime', async () => {
    const h = harness();
    const real = routed(h);
    setup({ api: { ...real, score: async () => Promise.reject(new ApiError(409, 'forgotten', 'Your name and streaks were removed just now, so this game is not on the board.')) } }, h);
    await startGame('sayings', 'type');
    await guess(answerOf(text('mess')));
    click('give-up');
    await vi.waitFor(() => expect(visible('name-form')).toBe(true));
    $<HTMLInputElement>('name').value = 'Ada';
    submit('name-form');
    await vi.waitFor(() => expect(text('name-status')).toBe('Your name and streaks were removed just now, so this game is not on the board.'));
    expect(visible('name-form')).toBe(false);
  });
});
