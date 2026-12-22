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
import { MODES, isMode, modeOf, type BoardEntry, type Deck, type GuessResponse, type Mode, type Period, type PuzzleView, type ScoreResult, type Style } from './shared/api';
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
   * Optional sign-in (src/signin.ts) calls this. Signed in: the account's
   * name and best streaks come from the server, which first moves this
   * device's streaks to the account (tried again if it fails). Signed out:
   * the device starts afresh only when that move was made; otherwise it keeps
   * its code, so its records stay its own and reachable (review, AM.10).
   */
  signedInChanged(signedIn: boolean): Promise<void>;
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

  const identity = async (): Promise<Identity> => ({
    token: deps.local.token(),
    session: deps.session ? await deps.session() : null,
  });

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
    try {
      const r = await deps.api.start(mode, await identity());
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
      setBusy(false);
      show('setup');
      ui.setupError.textContent = message(err);
      ui.setupError.hidden = false;
    }
  }

  async function answer(a: { guess: string } | { choice: number } | { giveUp: true }) {
    if (busy || !runId) return;
    setBusy(true);
    let r: GuessResponse;
    try {
      if ('guess' in a) r = await deps.api.guess(runId, a.guess);
      else if ('choice' in a) r = await deps.api.choose(runId, a.choice);
      else r = await deps.api.giveUp(runId);
    } catch (err) {
      setBusy(false);
      ui.feedback.className = 'feedback error';
      ui.feedback.textContent = message(err);
      return;
    }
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
    const saved = deps.local.name();
    if (saved) {
      await submitScore(finishedRun, saved);
    } else {
      ui.nameForm.hidden = false;
    }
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
    try {
      const r = await deps.api.score(id, cleanName(raw), await identity());
      deps.local.setName(r.name);
      if (r.best > deps.local.best(r.mode)) deps.local.setBest(r.mode, r.best);
      ui.nameForm.hidden = true;
      ui.nameStatus.textContent = rankText(r);
      track('score', { mode: r.mode });
      if (boardMode === r.mode) renderBoard(period === 'all' ? r.board : r.weekBoard);
    } catch (err) {
      ui.nameStatus.className = 'status error';
      ui.nameStatus.textContent = message(err);
      const code = err instanceof ApiError ? err.code : '';
      // A name problem: let them choose another. A saved name that is now refused: ask afresh.
      if (['name-taken', 'bad-name', 'name-blocked'].includes(code)) {
        ui.nameForm.hidden = false;
        ui.name.value = cleanName(raw);
        ui.name.focus();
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
      const who = await identity();
      const mine = await deps.api.mine(who);
      const data = {
        app: 'Autocomplete Mess',
        address: 'https://autocomplete-mess.hintwise.org/',
        exportedAt: new Date().toISOString(),
        player: who.session ? 'your HintWise account' : 'this browser',
        name: mine.name,
        bestStreaks: Object.fromEntries(Object.entries(mine.best).map(([m, n]) => [MODE_LABEL[m as Mode], n])),
        recordMadeAt: mine.createdAt,
        recordChangedAt: mine.updatedAt,
        sentencesShown: {
          about: 'Ids of the sentences you have been shown in each game, kept so they do not come back. An id names a sentence in the game’s list; it is not the sentence.',
          ...Object.fromEntries(Object.entries(mine.shown).map(([m, ids]) => [MODE_LABEL[m as Mode], { count: ids.length, ids }])),
        },
        boardEntries: mine.entries.map((e) => ({
          game: MODE_LABEL[e.mode],
          board: e.period === 'all' ? 'all time' : `week ${e.week ?? ''}`.trim(),
          name: e.name,
          streak: e.best,
          setAt: e.at,
          place: e.rank,
        })),
      };
      (deps.download ?? ((f, t) => saveFile(doc, f, t)))('autocomplete-mess-my-data.json', `${JSON.stringify(data, null, 2)}\n`);
      const stored = mine.name || Object.keys(mine.shown).length > 0;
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
    const elsewhere = 'A name put on the board from another device or browser has to be removed there.';
    try {
      const shown = { mode: boardMode, period };
      const r = await deps.api.forget(await identity(), open, shown);
      deps.local.forget();
      ui.forgetConfirm.hidden = true;
      ui.forgetStatus.textContent = r.onBoard
        ? 'Done. Your name and streaks are gone from every board, and this device starts fresh.'
        : r.forgotten
          ? `This browser had no name on the board. Its record of sentences shown is removed, and it starts fresh. ${elsewhere}`
          : `Nothing was stored for this browser, so nothing was removed. ${elsewhere}`;
      if (open) {
        runId = null;
        show('setup');
      }
      // The board as the server now has it; a cached copy could still show the name.
      if (r.board && shown.mode === boardMode && shown.period === period) renderBoard(r.board);
      else void loadBoard(true);
    } catch (err) {
      ui.forgetStatus.className = 'status error';
      ui.forgetStatus.textContent = message(err);
    } finally {
      ui.forgetYes.disabled = false;
    }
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

  // The device's records moved to the account in this sign-in (the server answered /api/me).
  let merged = false;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function signedInChanged(signedIn: boolean) {
    if (!signedIn) {
      // Throwing the code away strands whatever is still stored under it, so only a merged device starts afresh.
      if (merged) deps.local.forget();
      merged = false;
      void loadBoard();
      return;
    }
    merged = false;
    for (let attempt = 0; attempt <= MERGE_RETRY_MS.length && !merged; attempt++) {
      if (attempt > 0) await wait(MERGE_RETRY_MS[attempt - 1]);
      try {
        const me = await deps.api.me(await identity());
        merged = true;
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
    void loadBoard();
  }

  void loadBoard();
  return { boardReady: () => boardLoad, signedInChanged };
}

