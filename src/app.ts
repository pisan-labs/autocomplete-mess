/**
 * The game page. index.html holds every screen as static, hidden markup (a
 * fast, steady first paint); this module wires it up and switches screens:
 * choose a game → play sentences until one is missed → see the answer, go on
 * the board → play again. The leaderboard and "What is stored" are always
 * shown below.
 *
 * Everything a player or another player typed is set as textContent, never
 * as HTML.
 */
import { MODES, isMode, modeOf, type BoardEntry, type Deck, type ForgetResult, type GuessResponse, type Mode, type Period, type PuzzleView, type ScoreResult, type Style } from './shared/api';
import { cleanName, nameProblem } from './shared/name';
import { ApiError, type Api, type Identity } from './lib/api';
import type { LocalState } from './lib/local';

export type Track = (name: string, props?: Record<string, string | number>) => void;

export interface AppDeps {
  api: Api;
  local: LocalState;
  /** The platform's first-party analytics (window.hintwise.track), when loaded. */
  track?: Track;
  /** The HintWise session token when signed in (optional sign-in). */
  session?: () => Promise<string | null>;
  /** Saves a file for the player (Download my data); a link click by default. */
  download?: (filename: string, text: string) => void;
  /** Waits before a retry; the real clock unless a test gives one. */
  wait?: (ms: number) => Promise<void>;
  /** HintWise sign-in is offered on this page (its controls are drawn), so the page may mention it. */
  signInOffered?: () => boolean;
}

/** Waits before each retry of the merge at sign-in (/api/me). */
export const MERGE_RETRY_MS = [1_000, 3_000] as const;

function saveFile(doc: Document, filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export const MODE_LABEL: Readonly<Record<Mode, string>> = {
  'sayings-type': 'Sayings · Type it',
  'sayings-pick': 'Sayings · Pick it',
  'texts-type': 'Texts · Type it',
  'texts-pick': 'Texts · Pick it',
};

/** Streaks for analytics, in bands, so no event is tied to a single game. */
export function streakBand(n: number): string {
  if (n <= 0) return '0';
  if (n <= 4) return '1-4';
  if (n <= 11) return '5-11';
  if (n <= 24) return '12-24';
  return '25+';
}

export function rankText(r: Pick<ScoreResult, 'name' | 'rank' | 'weekRank' | 'best' | 'streak'>): string {
  const places: string[] = [];
  if (r.rank) places.push(`#${r.rank} all time`);
  if (r.weekRank) places.push(`#${r.weekRank} this week`);
  if (places.length) return `On the board as ${r.name}: ${places.join(', ')}.`;
  return `Saved as ${r.name}. Your best here is ${r.best}; not in the top 20 yet.`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface AppHandle {
  /** Resolves when the board shown has loaded (tests wait on it). */
  boardReady(): Promise<void>;
  /**
   * Optional sign-in (src/signin.ts) calls this, once per sign-in and at
   * each sign-out; `atOpen` for the state the page opened in. Signed in: the
   * account's name and best streaks come from the server, which first moves
   * this device's streaks to the account (tried again if it fails, and made
   * up by any signed-in start or score). Signed out: the game on screen ends,
   * the browser forgets the name and streaks, and its code too when
   * everything under it moved; otherwise it keeps the code, so its records
   * stay its own and reachable (review, AM.10; sign-in review, AM.40, AM.41).
   * A page that opens signed out does this only if someone was signed in
   * here when it last closed.
   */
  signedInChanged(signedIn: boolean, atOpen?: boolean): Promise<void>;
  /**
   * Delete my account calls this first (src/signin.ts): removes this
   * player's names and streaks, account and browser, with their session.
   * 'reauth' when the game's server finds the sign-in too old for the
   * platform to delete the account, and nothing was removed (AM.44). Throws
   * when it could not be done.
   */
  forgetForDeletion(session: string): Promise<'removed' | 'reauth'>;
}

export function mountApp(doc: Document, deps: AppDeps): AppHandle {
  const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const el = doc.getElementById(id);
    if (!el) throw new Error(`index.html is missing #${id}`);
    return el as T;
  };
  const ui = {
    setup: byId('setup'),
    setupForm: byId<HTMLFormElement>('setup-form'),
    start: byId<HTMLButtonElement>('start'),
    setupError: byId('setup-error'),
    play: byId('play'),
    playTitle: byId('play-title'),
    streak: byId('streak'),
    mess: byId('mess'),
    words: byId('words'),
    typeForm: byId<HTMLFormElement>('type-form'),
    guess: byId<HTMLInputElement>('guess'),
    choices: byId('choices'),
    feedback: byId('feedback'),
    giveUp: byId<HTMLButtonElement>('give-up'),
    over: byId('over'),
    overTitle: byId('over-title'),
    overMess: byId('over-mess'),
    overAnswer: byId('over-answer'),
    overStreak: byId('over-streak'),
    nameForm: byId<HTMLFormElement>('name-form'),
    name: byId<HTMLInputElement>('name'),
    nameStatus: byId('name-status'),
    again: byId<HTMLButtonElement>('again'),
    change: byId<HTMLButtonElement>('change'),
    boardMode: byId<HTMLSelectElement>('board-mode'),
    periodAll: byId<HTMLButtonElement>('period-all'),
    periodWeek: byId<HTMLButtonElement>('period-week'),
    boardBody: byId('board-body'),
    boardCaption: byId('board-caption'),
    boardStatus: byId('board-status'),
    exportData: byId<HTMLButtonElement>('export'),
    forget: byId<HTMLButtonElement>('forget'),
    forgetConfirm: byId('forget-confirm'),
    forgetYes: byId<HTMLButtonElement>('forget-yes'),
    forgetNo: byId<HTMLButtonElement>('forget-no'),
    forgetStatus: byId('forget-status'),
  };
  const track: Track = deps.track ?? (() => {});

  let mode: Mode = deps.local.lastMode() ?? 'sayings-type';
  let runId: string | null = null;
  let streak = 0;
  let busy = false;
  let boardMode: Mode = mode;
  let period: Period = 'all';
  let boardLoad: Promise<void> = Promise.resolve();

  // The session first, then the code: a page that opens signed out may start afresh while the sign-in code loads (AM.46).
  const identity = async (): Promise<Identity> => {
    const session = deps.session ? await deps.session() : null;
    return { token: deps.local.token(), session };
  };

  // Counts the sign-outs this page has seen: an answer to a request sent before one is the last person's, and is dropped (AM.46).
  let signOuts = 0;

  const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');

  function show(screen: 'setup' | 'play' | 'over') {
    ui.setup.hidden = screen !== 'setup';
    ui.play.hidden = screen !== 'play';
    ui.over.hidden = screen !== 'over';
  }

  function setBusy(on: boolean) {
    busy = on;
    for (const b of [ui.start, ui.giveUp, ...ui.choices.querySelectorAll('button')]) (b as HTMLButtonElement).disabled = on;
    for (const b of ui.typeForm.querySelectorAll('button')) b.disabled = on;
  }

  // The radios start at the last mode played on this device.
  function setRadios(m: Mode) {
    const [deck, style] = m.split('-') as [Deck, Style];
    for (const r of ui.setupForm.querySelectorAll<HTMLInputElement>('input[type=radio]')) {
      r.checked = (r.name === 'deck' && r.value === deck) || (r.name === 'style' && r.value === style);
    }
  }

  function chosenMode(): Mode {
    const data = new FormData(ui.setupForm);
    const m = modeOf(String(data.get('deck')) as Deck, String(data.get('style')) as Style);
    return isMode(m) ? m : 'sayings-type';
  }

  function showPuzzle(p: PuzzleView) {
    ui.mess.textContent = p.mess;
    ui.words.textContent = plural(p.words, 'word', 'words');
    if (p.choices) {
      ui.typeForm.hidden = true;
      ui.choices.hidden = false;
      ui.choices.replaceChildren(
        ...p.choices.map((text, i) => {
          const b = doc.createElement('button');
          b.type = 'button';
          b.textContent = text;
          b.addEventListener('click', () => void answer({ choice: i }));
          return b;
        }),
      );
      ui.choices.querySelector('button')?.focus();
    } else {
      ui.choices.hidden = true;
      ui.choices.replaceChildren();
      ui.typeForm.hidden = false;
      ui.guess.value = '';
      ui.guess.focus();
    }
  }

  async function start() {
    if (busy) return;
    mode = chosenMode();
    deps.local.setLastMode(mode);
    ui.setupError.hidden = true;
    // No sentence from the last game may linger while the next one loads.
    ui.mess.textContent = '';
    ui.choices.replaceChildren();
    setBusy(true);
    let asked = signOuts;
    try {
      const who = await identity();
      // Counted from here: a page that starts afresh while the sign-in code loads still starts this game (AM.55).
      asked = signOuts;
      // Sent without a session, it writes under this browser's code, whether or not its answer arrives (AM.56).
      if (!who.session) deps.local.setMerged(false);
      const r = await deps.api.start(mode, who);
      if (asked !== signOuts) return;
      // Anything written under this browser's code means the code is no longer empty: a start sent without a session
      // (one the page could not read), or one the server could not check, clears the flag (AM.40, AM.45).
      deps.local.setMerged(who.session !== null && r.asAccount === true);
      runId = r.runId;
      streak = 0;
      ui.playTitle.textContent = MODE_LABEL[mode];
      ui.streak.textContent = '0';
      ui.feedback.textContent = '';
      ui.feedback.className = 'feedback';
      show('play');
      setBusy(false);
      showPuzzle(r.puzzle);
      track('start', { mode });
      if (boardMode !== mode) {
        boardMode = mode;
        ui.boardMode.value = mode;
        void loadBoard();
      }
    } catch (err) {
      if (asked !== signOuts) return;
      setBusy(false);
      show('setup');
      ui.setupError.textContent = message(err);
      ui.setupError.hidden = false;
    }
  }

  async function answer(a: { guess: string } | { choice: number } | { giveUp: true }) {
    if (busy || !runId) return;
    setBusy(true);
    const asked = signOuts;
    let r: GuessResponse;
    try {
      if ('guess' in a) r = await deps.api.guess(runId, a.guess);
      else if ('choice' in a) r = await deps.api.choose(runId, a.choice);
      else r = await deps.api.giveUp(runId);
    } catch (err) {
      if (asked !== signOuts) return;
      setBusy(false);
      ui.feedback.className = 'feedback error';
      ui.feedback.textContent = message(err);
      return;
    }
    if (asked !== signOuts) return;
    setBusy(false);
    if (r.result === 'close') {
      ui.feedback.className = 'feedback close';
      ui.feedback.textContent = 'So close! Check the spelling and try once more.';
      ui.guess.focus();
      ui.guess.select();
      return;
    }
    if (r.result === 'wrong') {
      void finish(false, r.streak, r.answer, r.mess);
      return;
    }
    streak = r.streak;
    ui.streak.textContent = String(streak);
    if (!r.next) {
      void finish(true, streak, r.answer, null);
      return;
    }
    ui.feedback.className = 'feedback good';
    ui.feedback.textContent = `Right! It was “${r.answer}”.`;
    showPuzzle(r.next);
  }

  async function finish(perfect: boolean, final: number, answerText: string, mess: string | null) {
    const finishedRun = runId;
    streak = final;
    track('end', { mode, streak: streakBand(final), perfect: perfect ? 1 : 0 });
    const before = deps.local.best(mode);
    if (final > before) deps.local.setBest(mode, final);
    const best = Math.max(before, final);

    ui.overTitle.textContent = perfect ? 'Perfect run! You solved every sentence.' : 'Streak over';
    ui.overMess.textContent = mess ?? '';
    ui.overMess.parentElement!.hidden = mess === null;
    ui.overAnswer.textContent = answerText;
    ui.overStreak.textContent =
      `Your streak: ${final}.` + (final > before && before > 0 ? ' A new best on this device!' : ` Best here: ${best}.`);
    ui.nameStatus.textContent = '';
    ui.nameStatus.className = 'status';
    ui.nameForm.hidden = true;
    show('over');
    ui.overTitle.focus();

    if (final < 1 || !finishedRun) {
      ui.nameStatus.textContent = 'Solve at least one sentence to get on the board.';
      return;
    }
    const asked = signOuts;
    const saved = await nameToSend();
    if (asked !== signOuts) return;
    if (saved) {
      await submitScore(finishedRun, saved);
    } else {
      ui.nameForm.hidden = false;
    }
  }

  /**
   * The saved name, when it can go with the score unasked. Signed in before
   * this browser's records reached the account, it may be the browser's name
   * and not the account's: one more try of the move, and if that fails the
   * player chooses, so no account is renamed unasked (AM.40).
   */
  async function nameToSend(): Promise<string | null> {
    if (!deps.local.name()) return null;
    if (nameIsAccounts || !(await identity()).session) return deps.local.name();
    await mergeOnce(epoch);
    return nameIsAccounts ? deps.local.name() : null;
  }

  async function submitScore(id: string, raw: string) {
    const problem = nameProblem(raw);
    if (problem) {
      ui.nameStatus.className = 'status error';
      ui.nameStatus.textContent = problem;
      ui.nameForm.hidden = false;
      ui.name.focus();
      return;
    }
    ui.nameStatus.className = 'status';
    ui.nameStatus.textContent = 'Adding you to the board…';
    for (const b of ui.nameForm.querySelectorAll('button')) b.disabled = true;
    const asked = signOuts;
    try {
      const who = await identity();
      if (!who.session) deps.local.setMerged(false);
      const r = await deps.api.score(id, cleanName(raw), who);
      if (asked !== signOuts) return;
      // A signed-in score moves this browser's records to the account first, and the name is the account's now (AM.40).
      // One sent without a session (the page could not read it) wrote under this browser's code (AM.45).
      if (who.session) {
        deps.local.setMerged(true);
        nameIsAccounts = true;
      } else deps.local.setMerged(false);
      deps.local.setName(r.name);
      if (r.best > deps.local.best(r.mode)) deps.local.setBest(r.mode, r.best);
      ui.nameForm.hidden = true;
      ui.nameStatus.textContent = rankText(r);
      track('score', { mode: r.mode });
      if (boardMode === r.mode) renderBoard(period === 'all' ? r.board : r.weekBoard);
    } catch (err) {
      if (asked !== signOuts) return;
      ui.nameStatus.className = 'status error';
      ui.nameStatus.textContent = message(err);
      const code = err instanceof ApiError ? err.code : '';
      // A name problem: let them choose another. A saved name that is now refused: ask afresh.
      if (['name-taken', 'bad-name', 'name-blocked'].includes(code)) {
        ui.nameForm.hidden = false;
        ui.name.value = cleanName(raw);
        ui.name.focus();
      } else if (code === 'forgotten') {
        // A Forget me in another tab removed this score as it went on: sending again would put it back (AM.73).
        ui.nameForm.hidden = true;
      } else if (code !== 'already-submitted' && code !== 'not-your-game') {
        ui.nameForm.hidden = false;
      }
    } finally {
      for (const b of ui.nameForm.querySelectorAll('button')) b.disabled = false;
    }
  }

  function renderBoard(entries: BoardEntry[]) {
    const me = deps.local.name();
    ui.boardCaption.textContent = `Best streaks, ${MODE_LABEL[boardMode]}, ${period === 'all' ? 'all time' : 'this week'}`;
    ui.boardBody.replaceChildren(
      ...entries.map((e) => {
        const tr = doc.createElement('tr');
        if (me && e.name === me) tr.className = 'me';
        for (const [text, cls] of [[String(e.rank), ''], [e.name, 'name'], [String(e.best), '']] as const) {
          const td = doc.createElement('td');
          td.textContent = text;
          if (cls) td.className = cls;
          tr.append(td);
        }
        return tr;
      }),
    );
    ui.boardStatus.className = 'status';
    ui.boardStatus.textContent = entries.length
      ? ''
      : period === 'week'
        ? 'No streaks this week yet. Be the first!'
        : 'No streaks yet. Be the first!';
  }

  /** `fresh`: right after the player's own change, past any cached copy. */
  function loadBoard(fresh = false): Promise<void> {
    const want = { mode: boardMode, period };
    ui.boardStatus.className = 'status';
    ui.boardStatus.textContent = 'Loading the leaderboard…';
    boardLoad = deps.api.board(want.mode, want.period, fresh).then(
      (r) => {
        // A newer choice of game or period wins over a slow older answer.
        if (want.mode === boardMode && want.period === period) renderBoard(r.entries);
      },
      (err: unknown) => {
        if (want.mode !== boardMode || want.period !== period) return;
        ui.boardBody.replaceChildren();
        ui.boardStatus.className = 'status error';
        ui.boardStatus.textContent = `The leaderboard couldn’t load. ${message(err)}`;
      },
    );
    return boardLoad;
  }

  function setPeriod(p: Period) {
    period = p;
    ui.periodAll.setAttribute('aria-pressed', String(p === 'all'));
    ui.periodWeek.setAttribute('aria-pressed', String(p === 'week'));
    void loadBoard();
  }

  async function exportData() {
    ui.exportData.disabled = true;
    ui.forgetStatus.className = 'status';
    ui.forgetStatus.textContent = 'Getting your data…';
    try {
      let who = await identity();
      // Download my data never moves anything; signed in, the move is tried first, so the account's file holds the browser's too (AM.40).
      if (who.session && !deps.local.merged()) {
        await mergeOnce(epoch);
        who = await identity();
      }
      const mine = await deps.api.mine(who);
      const data = {
        app: 'Autocomplete Mess',
        address: 'https://autocomplete-mess.hintwise.org/',
        exportedAt: new Date().toISOString(),
        player: who.session ? 'your HintWise account' : 'this browser',
        name: mine.name,
        bestStreaks: Object.fromEntries(Object.entries(mine.best).map(([m, n]) => [MODE_LABEL[m as Mode], n])),
        recordMadeAt: mine.createdAt,
        nameTakenAt: mine.nameTakenAt ?? null,
        recordChangedAt: mine.updatedAt,
        lastGameOnBoardAt: mine.playedAt ?? null,
        sentencesShown: {
          about:
            'Ids of the sentences you have been shown in each game, kept so they do not come back, and when you last played that game: the record is deleted 12 months after it. An id names a sentence in the game’s list; it is not the sentence.',
          ...Object.fromEntries(
            Object.entries(mine.shown).map(([m, ids]) => [MODE_LABEL[m as Mode], { count: ids.length, ids, lastPlayedAt: mine.shownAt?.[m as Mode] ?? null }]),
          ),
        },
        boardEntries: mine.entries.map((e) => ({
          game: MODE_LABEL[e.mode],
          board: e.period === 'all' ? 'all time' : `week ${e.week ?? ''}`.trim(),
          name: e.name,
          streak: e.best,
          setAt: e.at,
          place: e.rank,
        })),
        movedToAccount: mine.movedAt
          ? {
              about: 'When this browser’s name, streaks and sentences moved to a HintWise account. The note is kept two days at most, so a game open at that moment goes on counting.',
              at: mine.movedAt,
            }
          : null,
      };
      (deps.download ?? ((f, t) => saveFile(doc, f, t)))('autocomplete-mess-my-data.json', `${JSON.stringify(data, null, 2)}\n`);
      const stored = mine.name || Object.keys(mine.shown).length > 0 || mine.movedAt || mine.entries.length > 0;
      ui.forgetStatus.textContent = stored ? 'Downloaded: everything stored for you.' : 'Downloaded. Nothing is stored for you yet.';
    } catch (err) {
      ui.forgetStatus.className = 'status error';
      ui.forgetStatus.textContent = message(err);
    } finally {
      ui.exportData.disabled = false;
    }
  }

  async function forget() {
    ui.forgetYes.disabled = true;
    ui.forgetStatus.className = 'status';
    ui.forgetStatus.textContent = 'Removing…';
    // A game on screen ends with it, so it cannot write the record again.
    const open = ui.play.hidden ? null : runId;
    try {
      const shown = { mode: boardMode, period };
      const who = await identity();
      const r = await deps.api.forget(who, open, shown);
      // Signed out, this removes only the browser's own; a name put on the board signed in is the account's (AM.42).
      const signedInToo = !who.session && deps.signInOffered?.() ? ' If you played signed in, sign in and choose Forget me again.' : '';
      const elsewhere = `A name put on the board from another device or browser has to be removed there.${signedInToo}`;
      deps.local.forget();
      deps.local.setMerged(true);
      ui.forgetConfirm.hidden = true;
      ui.forgetStatus.textContent = r.onBoard
        ? `Done. Your name and streaks are gone from every board, and this device starts fresh.${signedInToo}`
        : r.forgotten
          ? `This browser had no name on the board. Its record of sentences shown is removed, and it starts fresh. ${elsewhere}`
          : `Nothing was stored for this browser, so nothing was removed. ${elsewhere}`;
      afterForget(open, shown, r);
    } catch (err) {
      ui.forgetStatus.className = 'status error';
      ui.forgetStatus.textContent = message(err);
    } finally {
      ui.forgetYes.disabled = false;
    }
  }

  /** The game on screen has ended; the board shown is redrawn as the server now has it, past any cached copy. */
  function afterForget(open: string | null, shown: { mode: Mode; period: Period }, r: ForgetResult) {
    if (open && runId === open) {
      runId = null;
      show('setup');
    }
    if (r.board && shown.mode === boardMode && shown.period === period) renderBoard(r.board);
    else void loadBoard(true);
  }

  async function forgetForDeletion(session: string): Promise<'removed' | 'reauth'> {
    const open = ui.play.hidden ? null : runId;
    const shown = { mode: boardMode, period };
    let r: ForgetResult;
    try {
      r = await deps.api.forget({ token: deps.local.token(), session }, open, shown, true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reauth') return 'reauth';
      throw err;
    }
    // The account and this browser are both forgotten on the server; the browser forgets them too (AM.40).
    deps.local.forget();
    deps.local.setMerged(true);
    afterForget(open, shown, r);
    return 'removed';
  }

  // Wiring.
  setRadios(mode);
  ui.boardMode.value = boardMode;
  ui.setupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void start();
  });
  ui.typeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = ui.guess.value;
    if (!text.trim()) {
      ui.feedback.className = 'feedback error';
      ui.feedback.textContent = 'Type your guess first.';
      ui.guess.focus();
      return;
    }
    void answer({ guess: text });
  });
  ui.giveUp.addEventListener('click', () => void answer({ giveUp: true }));
  ui.nameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (runId) void submitScore(runId, ui.name.value);
  });
  ui.again.addEventListener('click', () => {
    setRadios(mode);
    void start();
  });
  ui.change.addEventListener('click', () => {
    setRadios(mode);
    show('setup');
    ui.start.focus();
  });
  ui.boardMode.addEventListener('change', () => {
    if (isMode(ui.boardMode.value)) boardMode = ui.boardMode.value;
    void loadBoard();
  });
  ui.periodAll.addEventListener('click', () => setPeriod('all'));
  ui.periodWeek.addEventListener('click', () => setPeriod('week'));
  ui.forget.addEventListener('click', () => {
    ui.forgetConfirm.hidden = false;
    ui.forgetStatus.textContent = '';
    ui.forgetNo.focus();
  });
  ui.forgetNo.addEventListener('click', () => {
    ui.forgetConfirm.hidden = true;
    ui.forget.focus();
  });
  ui.forgetYes.addEventListener('click', () => void forget());
  ui.exportData.addEventListener('click', () => void exportData());

  // Each sign-in and sign-out counts up, so work begun for one person stops when another arrives (AM.41).
  let epoch = 0;
  // Signed in: the saved name is the account's, as the server last said (/api/me or a score), not one this browser
  // had before signing in (AM.40). A start moves the records but does not say the account's name.
  let nameIsAccounts = false;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  /** One try of the move at sign-in (/api/me): the account's name and best streaks, once this browser's have joined them. */
  async function mergeOnce(asked: number): Promise<void> {
    try {
      const who = await identity();
      // No session the page can read: an answer would be the browser's, and say nothing about the account (AM.45).
      if (!who.session) return;
      const me = await deps.api.me(who);
      // Someone signed out or in while it was asked: the answer is not theirs.
      if (asked !== epoch) return;
      deps.local.setMerged(true);
      nameIsAccounts = true;
      if (me.name) deps.local.setName(me.name);
      else deps.local.clearName();
      for (const m of MODES) {
        const best = me.best[m];
        if (best !== undefined && best > deps.local.best(m)) deps.local.setBest(m, best);
      }
    } catch {
      // Tried again; and every signed-in start or score that sends this device's code makes the move too.
    }
  }

  /** At sign-out the game on screen ends, and nothing of the last person's stays up (AM.41). */
  function clearScreen() {
    runId = null;
    streak = 0;
    ui.mess.textContent = '';
    ui.choices.replaceChildren();
    ui.feedback.textContent = '';
    ui.nameStatus.textContent = '';
    ui.overAnswer.textContent = '';
    ui.overMess.textContent = '';
    ui.overStreak.textContent = '';
    ui.nameForm.hidden = true;
    ui.name.value = '';
    setBusy(false);
    show('setup');
  }

  async function signedInChanged(signedIn: boolean, atOpen = false) {
    const mine = ++epoch;
    nameIsAccounts = false;
    if (!signedIn) {
      // A page that opens signed out has nothing to undo, unless someone was signed in here when it closed.
      if (atOpen && !deps.local.signedIn()) return;
      signOuts++;
      deps.local.setSignedIn(false);
      clearScreen();
      // The name and streaks were the account's. Throwing the code away strands whatever is still stored
      // under it, so it goes only when everything under it moved (AM.10, AM.40).
      if (deps.local.merged()) deps.local.forget();
      else deps.local.clearScores();
      deps.local.setMerged(false);
      void loadBoard();
      return;
    }
    deps.local.setSignedIn(true);
    deps.local.setMerged(false);
    for (let attempt = 0; attempt <= MERGE_RETRY_MS.length && !deps.local.merged(); attempt++) {
      if (attempt > 0) await wait(MERGE_RETRY_MS[attempt - 1]);
      if (mine !== epoch) return;
      await mergeOnce(mine);
    }
    if (mine === epoch) void loadBoard();
  }

  void loadBoard();
  return { boardReady: () => boardLoad, signedInChanged, forgetForDeletion };
}

