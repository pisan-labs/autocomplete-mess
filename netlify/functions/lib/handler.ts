/**
 * The game's API, as a pure function of the request and its dependencies,
 * so tests and the local dev server (vite.config.ts) run exactly this code:
 *
 *   POST /api/runs            { mode, token? }             start a run: the first sentence
 *   POST /api/runs/guess      { runId, guess | choice }    judge an answer (game.ts)
 *   POST /api/runs/give-up    { runId }                    end the run, show the answer
 *   POST /api/scores          { runId, name, token? }      put a finished run on its mode's boards
 *   POST /api/me              { token? }                   the player's name and best streaks;
 *                                                          signed in, it first moves this device's
 *                                                          streaks to the account (adopt)
 *   POST /api/mine            { token? }                   everything stored for this player, read only
 *   POST /api/forget          { token?, runId?, mode?,     remove this player everywhere, end their
 *                               period?, deleting? }       open game, and send the board shown;
 *                                                          `deleting` (Delete my account) first checks
 *                                                          the sign-in is recent (session-age.ts)
 *   GET  /api/board?mode=&period=all|week                  a leaderboard, top 20
 *
 * Who the player is: a signed-in player sends their HintWise session as
 * `Authorization: Bearer`, and is their account (auth.ts); anyone else
 * sends `token`, a random value their browser made and keeps, and is that
 * device. Either way the store keeps only a sha256 of it.
 *
 * The run lives on the server, so the browser never holds an answer before
 * its guess, and a streak on the board is one the server counted.
 * Every body is capped at MAX_BODY_BYTES before it is parsed. Errors are
 * JSON `{ error, message }`, the message in plain words for the player.
 */
import {
  isMode,
  MODES,
  type BoardResponse,
  type ForgetResult,
  type MeResult,
  type MineResult,
  type Mode,
  type Period,
  type ScoreResult,
  type StartResponse,
} from '../../../src/shared/api';
import { cleanName, nameKey, nameProblem } from '../../../src/shared/name';
import { recentEnough, signedInAt, SIGN_IN_AGAIN_FIRST } from '../../../src/shared/session-age';
import { bearerToken, sessionShaped, type VerifyUser } from './auth';
import { isBlockedName } from './blocklist';
import { asBoard, boardKey, isoWeek, rankOf, ranked, withMerged, withName, withoutPlayer, withScore, type StoredEntry } from './board';
import { applyAnswer, CHOICES, giveUp, isRun, newRun, pickNext, poolOf, recordAfter, recordsMerged, toView, type Answer, type Puzzle, type Rng, type Run, type Step } from './game';
import { isToken, newRunId, runKey } from './ids';
import { accountWithin, addressWithin, playerWithin } from './limits';
import { asPlayer, boardsKept, deletedKey, forgetOne, idsOf, later, ownerOf, releaseName, seenAt, seenKey, stillHeld, type PlayerRecord } from './records';
import { update, type KV } from './store';

export interface Deps {
  kv: KV;
  puzzles: readonly Puzzle[];
  now: () => Date;
  rng: Rng;
  randomId: () => string;
  sha256Hex: (text: string) => Promise<string>;
  /** Checks a HintWise session; absent while sign-in is switched off. */
  verifyUser?: VerifyUser;
  /** The visitor's IP, for the hourly limit on new runs; no limit when unknown. */
  clientIp?: string;
  log?: (message: string) => void;
}

export const MAX_BODY_BYTES = 2_048;
export const MAX_GUESS_CHARS = 300;
export { STARTS_PER_HOUR } from './limits';

export function json(status: number, body: unknown, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    // Netlify's [[headers]] rules cover the files it serves, not a function's answers, so the API says it here.
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache, 'x-robots-tag': 'noindex' },
  });
}

export function fail(status: number, error: string, message: string): Response {
  return json(status, { error, message });
}

class HttpError extends Error {
  constructor(readonly response: Response) {
    super('http error');
  }
}

function reject(status: number, error: string, message: string): never {
  throw new HttpError(fail(status, error, message));
}

const UNREADABLE = 'The game sent something it could not read. Please reload the page.';

/** The body as a JSON object, read up to MAX_BODY_BYTES and no further. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) reject(413, 'too-large', 'That was too long to send.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        reject(413, 'too-large', 'That was too long to send.');
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    reject(400, 'bad-json', UNREADABLE);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) reject(400, 'bad-json', UNREADABLE);
  return parsed as Record<string, unknown>;
}

type Route = 'start' | 'guess' | 'give-up' | 'score' | 'me' | 'mine' | 'forget' | 'board';

const ROUTES: Readonly<Record<string, { route: Route; method: 'GET' | 'POST' }>> = {
  '/api/runs': { route: 'start', method: 'POST' },
  '/api/runs/guess': { route: 'guess', method: 'POST' },
  '/api/runs/give-up': { route: 'give-up', method: 'POST' },
  '/api/scores': { route: 'score', method: 'POST' },
  '/api/me': { route: 'me', method: 'POST' },
  '/api/mine': { route: 'mine', method: 'POST' },
  '/api/forget': { route: 'forget', method: 'POST' },
  '/api/board': { route: 'board', method: 'GET' },
};

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const match = ROUTES[url.pathname.replace(/\/+$/, '')];
  if (!match) return fail(404, 'not-found', 'No such address.');
  if (req.method !== match.method) return fail(405, 'method', `Use ${match.method} here.`);
  const log = deps.log ?? ((m: string) => console.error(m));
  try {
    if (match.route === 'board') return await board(url.searchParams, deps);
    const body = await readBody(req);
    switch (match.route) {
      case 'start':
        return await start(req, body, deps);
      case 'guess':
        return await guess(body, deps);
      case 'give-up':
        return await surrender(body, deps);
      case 'score':
        return await score(req, body, deps);
      case 'me':
        return await me(req, body, deps);
      case 'mine':
        return await mine(req, body, deps);
      case 'forget':
        return await forget(req, body, deps);
    }
  } catch (err) {
    if (err instanceof HttpError) return err.response;
    log(`api ${match.route}: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    return fail(503, 'store', "The game's storage is not answering just now. Please try again in a minute.");
  }
}

interface Who {
  /** The player's store id: a hash of their account (signed in) or of their device token. */
  player: string;
  /** Signed in and the device token sent too: the device's own id, whose streaks the account adopts. */
  device: string | null;
  /** The HintWise session checked out: `player` is the account. */
  signedIn: boolean;
}

async function whoIs(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Who> {
  const session = bearerToken(req.headers.get('authorization'));
  if (session) {
    if (!deps.verifyUser) reject(401, 'sign-in-off', 'Sign-in is not available yet. You can play with a nickname.');
    if (!sessionShaped(session)) reject(401, 'signed-out', 'Your sign-in has expired. Please sign in again.');
    const who = await deps.verifyUser(session);
    if (who.kind === 'user') {
      return {
        player: await deps.sha256Hex(`user:${who.id}`),
        device: isToken(body.token) ? await deps.sha256Hex(`player:${body.token}`) : null,
        signedIn: true,
      };
    }
    if (who.kind === 'signed-out') reject(401, 'signed-out', 'Your sign-in has expired. Please sign in again.');
    deps.log?.(`auth unavailable: ${who.why}`);
    reject(503, 'auth-unavailable', 'Your sign-in could not be checked just now. Please try again in a minute.');
  }
  if (!isToken(body.token)) reject(400, 'bad-token', 'Please reload the page and try again.');
  return { player: await deps.sha256Hex(`player:${body.token}`), device: null, signedIn: false };
}

/**
 * Who asks, with this device's records moved to the account first when a
 * signed-in player sends the device's token too. Every signed-in call that
 * writes does this, so a merge that failed on sign-in (/api/me) is made up
 * at the next one, and nothing stays stranded under the device (review, AM.10).
 */
async function whoMerged(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Who> {
  const who = await whoIs(req, body, deps);
  // An account being deleted takes nothing more: no start, score or sign-in writes under it (AM.73).
  if (who.signedIn && stillHeld((await deps.kv.get(deletedKey(who.player)))?.value, deps.now().getTime())) {
    reject(401, 'account-deleted', 'This HintWise account is being deleted, so nothing more is saved to it.');
  }
  if (who.device) await adopt(who.device, who.player, deps);
  return who;
}

const BUSY_NETWORK = 'A great many games have come from your network this hour. Please try again in a little while.';

/** The other requests that write are counted per address (limits.ts), before any work or sign-in check. */
async function slowDown(kind: 'score' | 'other', deps: Deps): Promise<void> {
  if (!(await addressWithin(kind, deps.clientIp, deps))) reject(429, 'slow-down', BUSY_NETWORK);
}

/**
 * Who starts a run. Every run has a player, so its sentences join their
 * record and only they can put it on the board. A sign-in that cannot be
 * checked falls back to the device's token, so the game goes on; the answer
 * says so (`asAccount` false), and the page then keeps the device's code at
 * sign-out, so what this run records stays reachable (sign-in review, AM.40).
 */
async function playerOf(req: Request, body: Record<string, unknown>, deps: Deps): Promise<{ player: string; asAccount: boolean }> {
  try {
    const who = await whoMerged(req, body, deps);
    return { player: who.player, asAccount: who.signedIn };
  } catch (err) {
    if (!(err instanceof HttpError) || !isToken(body.token)) throw err;
    return { player: await deps.sha256Hex(`player:${body.token}`), asAccount: false };
  }
}

async function start(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Response> {
  const mode = body.mode;
  if (!isMode(mode)) return fail(400, 'bad-mode', 'Choose a game to play.');
  // The address first: it costs no call to the sign-in service.
  if (!(await addressWithin('start', deps.clientIp, deps))) return fail(429, 'slow-down', BUSY_NETWORK);
  const { player, asAccount } = await playerOf(req, body, deps);
  if (!(await playerWithin(player, deps))) {
    return fail(429, 'slow-down', 'That is a lot of games in one hour. Please take a short break and come back.');
  }
  const pool = poolOf(deps.puzzles, mode);
  const record = idsOf((await deps.kv.get(seenKey(player, mode)))?.value);
  const first = pickNext(pool, [], 0, deps.rng, record);
  if (!first) return fail(503, 'no-puzzles', 'There are no sentences to play in this game just now.');
  const now = deps.now();
  const id = newRunId(now, deps.randomId());
  // The pick takes a sentence already on record only when its level has nothing new left.
  const restart = record.includes(first.id);
  const run = newRun(id, mode, now, first, deps.rng, player, recordAfter(record, first, pool, [], restart));
  // The record first: nothing is shown yet, so a failure here is a plain 503, and the game's later
  // right answers find a record to add to (review round 3, AM.35).
  await writeRecord(player, mode, first, [], restart, true, null, deps);
  if (!(await deps.kv.create(runKey(id) as string, run))) {
    return fail(503, 'store', 'The game could not start. Please try again.');
  }
  const out: StartResponse = { runId: id, mode, streak: 0, puzzle: toView(first, run.choices), poolSize: pool.length, asAccount };
  return json(201, out);
}

async function loadRun(body: Record<string, unknown>, deps: Deps): Promise<{ key: string; run: Run; etag: string }> {
  const key = runKey(body.runId);
  if (!key) reject(400, 'bad-run', 'That game could not be found. Please start a new one.');
  const hit = await deps.kv.get(key);
  if (!hit || !isRun(hit.value) || !isMode(hit.value.mode)) reject(404, 'run-not-found', 'That game has expired. Please start a new one.');
  return { key, run: hit.value, etag: hit.etag };
}

function currentPuzzle(run: Run, deps: Deps): Puzzle {
  if (run.status !== 'playing' || !run.current) reject(409, 'run-over', 'This game is over. Start a new one to play again.');
  const p = deps.puzzles.find((x) => x.id === run.current);
  if (!p) reject(409, 'puzzle-retired', 'This sentence was retired. Please start a new game.');
  return p;
}

/**
 * The note adopt leaves at `moved/<device>`: the account the device's records
 * went to, and when (UTC, ISO 8601). It is there only for a game the device
 * began before that moment, so it lives as long as such a game can: the
 * cleanup removes it on the same day rule as runs (cleanup.ts), and Forget me
 * removes it at once (sign-in review, AM.39).
 */
interface MovedNote {
  to: string;
  at: string;
}

function noteOf(x: unknown): MovedNote | null {
  if (!x || typeof x !== 'object') return null;
  const n = x as { to?: unknown; at?: unknown };
  return typeof n.to === 'string' && typeof n.at === 'string' && Number.isFinite(Date.parse(n.at)) ? { to: n.to, at: n.at } : null;
}

/**
 * Adds `served` to the player's record. A sentence joins the record the
 * moment it is shown, not when the game ends: a game left open has shown its
 * sentences, and the answers of those solved, all the same (review of main,
 * AM.17). At a right answer (`create` false) the record must still exist:
 * Forget me in another tab removed it, and it stays removed (AM.12). When it
 * is missing because the device's records moved to an account that signed in
 * on it during this game (`since`, the game's start, is before the note),
 * the account's record takes the sentence, if it still exists (AM.10, AM.35).
 * A note older than the game says nothing about it, and is not followed
 * (sign-in review, AM.39).
 */
async function writeRecord(player: string, mode: Mode, served: Puzzle, inRun: readonly string[], restart: boolean, create: boolean, since: string | null, deps: Deps): Promise<void> {
  const pool = poolOf(deps.puzzles, mode);
  const at = deps.now().toISOString();
  const add = (always: boolean) => (cur: unknown) => (cur === null && !always ? undefined : { v: 1, ids: recordAfter(idsOf(cur), served, pool, inRun, restart), at });
  const r = await update(deps.kv, seenKey(player, mode), add(create));
  if (r.written || create || since === null) return;
  const note = noteOf((await deps.kv.get(`moved/${player}`))?.value);
  if (note && Date.parse(note.at) >= Date.parse(since)) await update(deps.kv, seenKey(note.to, mode), add(false));
}

/** At a right answer the game has already moved on (the run is written), so a failed write is logged, not answered (AM.24). */
async function remember(run: Run, player: string, served: Puzzle, restart: boolean, deps: Deps): Promise<void> {
  try {
    await writeRecord(player, run.mode, served, run.seen, restart, false, run.startedAt, deps);
  } catch (err) {
    deps.log?.(`api record: ${err instanceof Error ? err.name : 'error'}; the run keeps its copy`);
  }
}

async function save(key: string, etag: string, step: Step, deps: Deps, served: Puzzle | null = null, restart = false): Promise<Response> {
  if (!(await deps.kv.replace(key, step.run, etag))) {
    return fail(409, 'busy', 'Your last answer is still being checked. Please wait a moment.');
  }
  if (served && step.run.player) await remember(step.run, step.run.player, served, restart, deps);
  return json(200, step.response);
}

function answerFrom(body: Record<string, unknown>, run: Run): Answer {
  if (run.choices) {
    const index = body.choice;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= CHOICES) {
      reject(400, 'bad-choice', 'Pick one of the four sentences.');
    }
    return { kind: 'choice', index };
  }
  const text = body.guess;
  if (typeof text !== 'string' || !text.trim()) reject(400, 'bad-guess', 'Type your guess first.');
  if ([...text].length > MAX_GUESS_CHARS) reject(400, 'bad-guess', `Guesses can be at most ${MAX_GUESS_CHARS} characters.`);
  return { kind: 'text', text };
}

async function guess(body: Record<string, unknown>, deps: Deps): Promise<Response> {
  const { key, run, etag } = await loadRun(body, deps);
  const puzzle = currentPuzzle(run, deps);
  const answer = answerFrom(body, run);
  const pool = poolOf(deps.puzzles, run.mode);
  const step = applyAnswer(run, puzzle, answer, deps.now(), (r) => pickNext(pool, r.seen, r.streak, deps.rng, r.avoid ?? []), deps.rng);
  // A right answer that brings a new sentence: the run keeps its copy of the record up to date,
  // so its next pick still prefers what is new to the player.
  const served = step.run.current !== run.current ? (pool.find((p) => p.id === step.run.current) ?? null) : null;
  const restart = !!served && (run.avoid ?? []).includes(served.id);
  if (served && step.run.player) step.run = { ...step.run, avoid: recordAfter(run.avoid ?? [], served, pool, step.run.seen, restart) };
  return save(key, etag, step, deps, served, restart);
}

async function surrender(body: Record<string, unknown>, deps: Deps): Promise<Response> {
  const { key, run, etag } = await loadRun(body, deps);
  return save(key, etag, giveUp(run, currentPuzzle(run, deps), deps.now()), deps);
}

/** A name the owner removed (moderate.ts): its slot stays, held by nobody. */
function isRemoved(x: unknown): boolean {
  return !!x && typeof x === 'object' && (x as { removed?: unknown }).removed === true;
}

const NAME_REFUSED = "That name can't go on the board. Please choose another.";

/** A reservation counts as abandoned only past the life of a game, so a holder between its name and its record keeps it (AM.60). */
export const RESERVATION_GRACE_MS = 2 * 86_400_000;

/**
 * A reservation nobody can reach: made more than two days ago (or before
 * reservations carried a time), by an id with no record and no record of
 * sentences shown in any game (AM.53, AM.60).
 */
async function abandoned(holder: unknown, id: string, deps: Deps): Promise<boolean> {
  const at = holder && typeof holder === 'object' ? (holder as { at?: unknown }).at : undefined;
  const made = typeof at === 'string' ? Date.parse(at) : NaN;
  if (Number.isFinite(made) && deps.now().getTime() - made < RESERVATION_GRACE_MS) return false;
  const keys = [`player/${id}`, ...MODES.map((m) => seenKey(id, m))];
  return (await Promise.all(keys.map((k) => deps.kv.get(k)))).every((hit) => hit === null);
}

/**
 * Holds `name` for `player`: taken now, or theirs already. A removed name, or
 * one someone else holds, answers as a refusal instead.
 */
async function claimName(name: string, player: string, deps: Deps): Promise<'created' | 'held' | Response> {
  const slot = `name/${nameKey(name)}`;
  const reservation = { v: 1, player, at: deps.now().toISOString() };
  for (let tries = 0; tries < 2; tries++) {
    if (await deps.kv.create(slot, reservation)) return 'created';
    const holder = await deps.kv.get(slot);
    if (!holder) continue; // freed between the two calls: try once more
    if (isRemoved(holder.value)) return fail(422, 'name-blocked', NAME_REFUSED);
    const owner = ownerOf(holder.value);
    if (owner === player) return 'held';
    // Held for over two days by an id with no record and no record of sentences shown: nobody can reach it (AM.53, AM.60).
    if (owner && (await abandoned(holder.value, owner, deps)) && (await deps.kv.replace(slot, reservation, holder.etag))) return 'created';
    break;
  }
  return fail(409, 'name-taken', 'Someone else has that name. Please choose another.');
}

async function score(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Response> {
  if (typeof body.name !== 'string') return fail(400, 'bad-name', 'Choose a name for the board.');
  const problem = nameProblem(body.name);
  if (problem) return fail(422, 'bad-name', problem);
  const name = cleanName(body.name);
  if (isBlockedName(name)) return fail(422, 'name-blocked', NAME_REFUSED);
  // When this send began: only a sign-in after it can have moved the record this send writes (AM.80).
  const sent = deps.now().toISOString();
  await slowDown('score', deps);
  const { player, device } = await whoMerged(req, body, deps);

  const { key, run, etag } = await loadRun(body, deps);
  if (run.status !== 'over') return fail(409, 'run-not-over', 'Finish the game first.');
  // Only the player who started the game may score it; signed in, a game this device began before signing in counts too.
  if (!run.player || (run.player !== player && run.player !== device)) {
    return fail(403, 'not-your-game', 'This game belongs to another browser or account (signing in or out during a game does that). Start a new game to go on the board.');
  }
  if (run.streak < 1) return fail(422, 'no-score', 'Solve at least one sentence to get on the board.');
  // Put on the board by someone else, or before a game recorded who scored it: done.
  if (run.submitted && run.submittedBy !== player) return fail(409, 'already-submitted', 'This game is already on the board.');

  // Every send, the first or one again after a failure part-way, holds the name to the same checks (review, AM.21).
  const claim = await claimName(name, player, deps);
  if (claim instanceof Response) return claim;
  // The name this player's entries showed before this game, kept from the first send, so a retry can finish a rename (AM.22).
  const before = run.submitted ? (run.submittedOver ?? null) : (asPlayer((await deps.kv.get(`player/${player}`))?.value)?.name ?? null);
  const marked: Run = { ...run, submitted: true, submittedBy: player, submittedName: name, submittedOver: before };
  // Mark the run before counting it, so two sends can't count it twice.
  if (!(await deps.kv.replace(key, marked, etag))) {
    // Another send of this game got there first. Give back a name taken just now, unless that send uses it too (AM.23).
    if (claim === 'created') {
      const now = await deps.kv.get(key);
      const winner = now && isRun(now.value) ? now.value.submittedName : undefined;
      if (!winner || nameKey(winner) !== nameKey(name)) await deps.kv.delete(`name/${nameKey(name)}`);
    }
    return fail(409, 'already-submitted', 'This game is already being put on the board.');
  }
  const result = await countScore(marked, player, name, deps);
  // A send again under another name: the name the earlier send took is given back (review round 3, AM.34).
  if (run.submittedName && nameKey(run.submittedName) !== nameKey(name)) await releaseName(deps.kv, run.submittedName, player);
  // A Forget me or an account deletion that crossed this score has deleted the record by now: the entries
  // and the name this score just wrote go too, so none stays under a player who asked to be forgotten (AM.73, AM.64).
  if (!(await deps.kv.get(`player/${player}`))) {
    // Unless a sign-in in another tab moved the record to the account meanwhile: then the score follows it (AM.77).
    const followed = await followMove(marked, player, name, sent, deps);
    if (followed) return json(200, followed);
    await forgetOne(deps.kv, player, deps.now());
    return fail(409, 'forgotten', 'Your name and streaks were removed just now, so this game is not on the board.');
  }
  return json(200, result);
}

/**
 * When a sign-in in another tab moved this player's record to an account
 * (adopt, and its note) after this send began (`sent`, AM.80), and that
 * account still has a record, the score's two entries go to the account
 * under its name (this score's, if it has none), and the answer is the
 * account's. Null otherwise (AM.77). The account's record is read again after
 * the move: a deletion of the account sweeps the boards first and the record
 * last, so an entry moved behind its sweep is taken off again (AM.79).
 */
async function followMove(run: Run, player: string, name: string, sent: string, deps: Deps): Promise<ScoreResult | null> {
  const note = noteOf((await deps.kv.get(`moved/${player}`))?.value);
  if (!note || note.to === player || Date.parse(note.at) < Date.parse(sent)) return null;
  const account = asPlayer((await deps.kv.get(`player/${note.to}`))?.value);
  if (!account) return null;
  const week = isoWeek(new Date(run.endedAt ?? deps.now().toISOString()));
  const thisWeek = isoWeek(deps.now());
  const shown = account.name ?? name;
  const move = (cur: unknown) => withMerged(cur, player, note.to, shown);
  const all = (await update(deps.kv, boardKey(run.mode, 'all', week), move)).value;
  const wk = (await update(deps.kv, boardKey(run.mode, 'week', week), move)).value;
  if (!(await deps.kv.get(`player/${note.to}`))) {
    for (const period of ['all', 'week'] as const) await update(deps.kv, boardKey(run.mode, period, week), (cur) => withoutPlayer(cur, note.to));
    return null;
  }
  const shownWeek = week === thisWeek ? wk : (await deps.kv.get(boardKey(run.mode, 'week', thisWeek)))?.value;
  return {
    mode: run.mode,
    name: shown,
    streak: run.streak,
    best: account.best[run.mode] ?? run.streak,
    rank: rankOf(all, note.to),
    weekRank: rankOf(shownWeek, note.to),
    week: thisWeek,
    board: ranked(all),
    weekBoard: ranked(shownWeek),
  };
}

/**
 * Puts a marked run on the player's record and its mode's boards. Every write
 * is safe to repeat, so a retry after a failure part-way finishes the job.
 * The week is the week the game ended, not the week it was sent.
 */
async function countScore(run: Run, player: string, name: string, deps: Deps): Promise<ScoreResult> {
  const now = deps.now().toISOString();
  let oldName: string | null = null;
  const record = await update(deps.kv, `player/${player}`, (cur): PlayerRecord => {
    const prev = asPlayer(cur);
    oldName = prev ? prev.name : null;
    const best = { ...(prev ? prev.best : {}) };
    best[run.mode] = Math.max(best[run.mode] ?? 0, run.streak);
    return { v: 1, name, best, createdAt: prev ? prev.createdAt : now, updatedAt: now, playedAt: now };
  });
  if (oldName !== null && nameKey(oldName) !== nameKey(name)) await releaseName(deps.kv, oldName, player);

  const endedAt = run.endedAt ?? now;
  const entry: StoredEntry = { player, name, best: run.streak, at: endedAt };
  const week = isoWeek(new Date(endedAt));
  const thisWeek = isoWeek(deps.now());
  const all = (await update(deps.kv, boardKey(run.mode, 'all', week), (cur) => withScore(cur, entry))).value;
  const wk = (await update(deps.kv, boardKey(run.mode, 'week', week), (cur) => withScore(cur, entry))).value;
  // A new name shows on every entry of this player on the boards shown: all time and this week, in every game.
  // Either the record's name a moment ago or the one before this game may differ (review round 3, AM.33).
  if ((oldName !== null && oldName !== name) || (run.submittedOver != null && run.submittedOver !== name)) await renameEverywhere(player, name, thisWeek, deps);
  // The page shows this week's board; a game that ended last week went on last week's.
  const shownWeek = week === thisWeek ? wk : (await deps.kv.get(boardKey(run.mode, 'week', thisWeek)))?.value;
  return {
    mode: run.mode,
    name,
    streak: run.streak,
    best: (record.written ? record.value.best[run.mode] : undefined) ?? run.streak,
    rank: rankOf(all, player),
    weekRank: rankOf(shownWeek, player),
    week: thisWeek,
    board: ranked(all),
    weekBoard: ranked(shownWeek),
  };
}

async function renameEverywhere(player: string, name: string, week: string, deps: Deps): Promise<void> {
  for (const mode of MODES) {
    for (const period of ['all', 'week'] as const) {
      await update(deps.kv, boardKey(mode, period, week), (cur) => withName(cur, player, name));
    }
  }
}

/**
 * A device's streaks join the account signed in on it: best streaks merge
 * (the higher of each), the account keeps its name if it has one (else it
 * takes the device's, reservation and all), every board entry moves over,
 * and the device's record is deleted. Run on /api/me, which the page calls
 * when someone signs in.
 */
async function adopt(device: string, account: string, deps: Deps): Promise<void> {
  if (device === account) return;
  const dev = asPlayer((await deps.kv.get(`player/${device}`))?.value);
  if (!dev) {
    if (await adoptSeen(device, account, deps)) await markMoved(device, account, deps);
    return;
  }
  const now = deps.now().toISOString();
  const merged = await update(deps.kv, `player/${account}`, (cur): PlayerRecord => {
    const acc = asPlayer(cur);
    const best = { ...dev.best };
    for (const m of MODES) {
      const a = acc?.best[m];
      if (a !== undefined) best[m] = Math.max(a, best[m] ?? 0);
    }
    // A merge changes the record but is not play: the 12 months still count from the later of the two games (AM.52).
    const playedAt = later(acc ? (acc.playedAt ?? acc.updatedAt) : null, dev.playedAt ?? dev.updatedAt);
    return { v: 1, name: acc?.name ?? dev.name, best, createdAt: acc?.createdAt ?? dev.createdAt, updatedAt: now, ...(playedAt ? { playedAt } : {}) };
  });
  const name = merged.written ? merged.value.name : null;
  if (dev.name) {
    const slot = `name/${nameKey(dev.name)}`;
    const hit = await deps.kv.get(slot);
    if (hit && ownerOf(hit.value) === device) {
      const keeps = name !== null && nameKey(name) === nameKey(dev.name);
      if (keeps) await deps.kv.replace(slot, { v: 1, player: account, at: now }, hit.etag);
      else await deps.kv.delete(slot);
    }
  }
  if (name !== null) {
    for (const key of await deps.kv.keys('board/')) {
      await update(deps.kv, key, (cur) => withMerged(cur, device, account, name));
    }
  }
  await adoptSeen(device, account, deps);
  // The note first, so a score that finds the record gone finds the note too (AM.80).
  await markMoved(device, account, deps);
  await deps.kv.delete(`player/${device}`);
}

/** Where a device's records went, and when, so a game it began before then keeps recording, under the account. */
async function markMoved(device: string, account: string, deps: Deps): Promise<void> {
  const at = deps.now().toISOString();
  await update(deps.kv, `moved/${device}`, () => ({ v: 1, to: account, at }));
}

/** The device's record of sentences shown joins the account's, mode by mode; true when any moved. */
async function adoptSeen(device: string, account: string, deps: Deps): Promise<boolean> {
  let moved = false;
  for (const mode of MODES) {
    const from = await deps.kv.get(seenKey(device, mode));
    if (!from) continue;
    const pool = poolOf(deps.puzzles, mode);
    // The later of the two records' times, not the merge's: a sign-in alone does not restart the 12 months (AM.52).
    const fromAt = (from.value as { at?: unknown } | null)?.at;
    await update(deps.kv, seenKey(account, mode), (cur) => {
      const curAt = (cur as { at?: unknown } | null)?.at;
      const at = later(typeof curAt === 'string' ? curAt : null, typeof fromAt === 'string' ? fromAt : null) ?? deps.now().toISOString();
      return { v: 1, ids: recordsMerged(idsOf(cur), idsOf(from.value), pool), at };
    });
    await deps.kv.delete(seenKey(device, mode));
    moved = true;
  }
  return moved;
}

async function me(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Response> {
  await slowDown('other', deps);
  const { player } = await whoMerged(req, body, deps);
  const record = asPlayer((await deps.kv.get(`player/${player}`))?.value);
  const out: MeResult = { name: record ? record.name : null, best: record ? record.best : {} };
  return json(200, out);
}

/** The browser whose code was sent: signed out, the player; signed in, the device beside the account. */
function browserOf(who: Who): string | null {
  return who.signedIn ? who.device : who.player;
}

/**
 * Everything stored for this player, for Download my data (review of main,
 * AM.14): the record with its dates, the sentences shown in each game (by
 * id: an id names a sentence in the game's list, and is not the sentence),
 * each board entry with its time, and when this browser's records moved to
 * an account, while that note is kept (AM.39). It changes nothing: signing
 * in merges on /api/me, never here.
 */
async function mine(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Response> {
  await slowDown('other', deps);
  const who = await whoIs(req, body, deps);
  const player = who.player;
  const browser = browserOf(who);
  const hit = await deps.kv.get(`player/${player}`);
  const record = asPlayer(hit?.value);
  const shown: MineResult['shown'] = {};
  const shownAt: MineResult['shownAt'] = {};
  for (const mode of MODES) {
    const value = (await deps.kv.get(seenKey(player, mode)))?.value;
    const ids = idsOf(value);
    if (ids.length) shown[mode] = ids;
    const at = seenAt(value);
    if (ids.length && at !== null) shownAt[mode] = new Date(at).toISOString();
  }
  // Every kept board, together, whether or not there is a record: an entry can outlive its record (AM.54, AM.58).
  const entries: MineResult['entries'] = [];
  const keys = boardsKept(deps.now());
  // The name's reservation too: when it was taken is stored there (AM.63).
  const [boards, slot] = await Promise.all([Promise.all(keys.map((key) => deps.kv.get(key))), record?.name ? deps.kv.get(`name/${nameKey(record.name)}`) : null]);
  const slotAt = slot && ownerOf(slot.value) === player ? (slot.value as { at?: unknown }).at : undefined;
  keys.forEach((key, i) => {
    const board = boards[i]?.value;
    const mineHere = asBoard(board).entries.find((e) => e.player === player);
    if (!mineHere) return;
    const [, mode, period, week] = key.split('/') as [string, Mode, 'all' | 'week', string | undefined];
    entries.push({ mode, period, ...(week ? { week } : {}), name: mineHere.name, best: mineHere.best, at: mineHere.at, rank: rankOf(board, player) });
  });
  const out: MineResult = {
    name: record ? record.name : null,
    best: record ? record.best : {},
    createdAt: record ? record.createdAt : null,
    updatedAt: record ? record.updatedAt : null,
    playedAt: record ? (record.playedAt ?? record.updatedAt) : null,
    nameTakenAt: typeof slotAt === 'string' ? slotAt : null,
    shown,
    shownAt,
    entries,
    movedAt: browser ? (noteOf((await deps.kv.get(`moved/${browser}`))?.value)?.at ?? null) : null,
  };
  return json(200, out);
}

/**
 * The platform's forget call at an account deletion (a session and
 * `confirm: "DELETE"`, outside-apps.ts) comes from the platform's address for
 * every HintWise app, so it is counted per account once the session is
 * checked, and the address is counted only for a session that is refused or
 * cannot be checked (limits.ts, AM.74).
 */
async function platformCaller(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Who> {
  let who: Who;
  try {
    who = await whoIs(req, body, deps);
  } catch (err) {
    if (err instanceof HttpError) await slowDown('other', deps);
    throw err;
  }
  if (!(await accountWithin(who.player, deps))) reject(429, 'slow-down', 'That is a lot of requests for one account this hour. Please try again later.');
  return who;
}

async function forget(req: Request, body: Record<string, unknown>, deps: Deps): Promise<Response> {
  const fromPlatform = body.confirm === 'DELETE' && bearerToken(req.headers.get('authorization')) !== null;
  if (!fromPlatform) await slowDown('other', deps);
  const who = fromPlatform ? await platformCaller(req, body, deps) : await whoIs(req, body, deps);
  const { player, device } = who;
  // Delete my account: the platform deletes the account only for a sign-in from the last 15 minutes, so the game
  // removes its data only for one from the last 14, by this function's clock, before anything is touched (AM.44).
  if (body.deleting === true && who.signedIn) {
    const session = bearerToken(req.headers.get('authorization')) ?? '';
    if (!recentEnough(signedInAt(session), deps.now().getTime())) return fail(403, 'reauth', SIGN_IN_AGAIN_FIRST);
  }
  // An account deletion, from the platform or this game's own Delete my account: a note first, so a start, score or
  // sign-in that lands before the sign-in service deletes the account writes nothing under it again (AM.73).
  if (who.signedIn && (fromPlatform || body.deleting === true)) await update(deps.kv, deletedKey(player), () => ({ v: 1, at: deps.now().toISOString() }));
  // The game on screen ends here: it would otherwise write the record of sentences shown again (AM.12).
  const openRun = runKey(body.runId);
  if (openRun) {
    const hit = await deps.kv.get(openRun);
    if (hit && isRun(hit.value) && hit.value.player && (hit.value.player === player || hit.value.player === device)) await deps.kv.delete(openRun);
  }
  // Signed in with this device's token too: the device is forgotten with the account, whether or not
  // its records were ever merged, so Forget me and Delete my account strand nothing (review, AM.10).
  const ids = device && device !== player ? [player, device] : [player];
  // The note that this browser's records moved to an account goes too, signed in or out (AM.39), and first,
  // so a score crossing this Forget me does not follow it to the account (AM.80).
  const browser = browserOf(who);
  if (browser) await deps.kv.delete(`moved/${browser}`);
  let forgotten = false;
  let onBoard = false;
  for (const id of ids) {
    const r = await forgetOne(deps.kv, id, deps.now());
    forgotten = forgotten || r.removed;
    onBoard = onBoard || r.onBoard;
  }
  const out: ForgetResult = { forgotten, onBoard };
  // The board the page shows, from the store, not from Netlify's edge copy of GET /api/board (review, AM.7).
  if (isMode(body.mode)) out.board = ranked((await deps.kv.get(boardKey(body.mode, body.period === 'week' ? 'week' : 'all', isoWeek(deps.now()))))?.value);
  return json(200, out);
}

async function board(params: URLSearchParams, deps: Deps): Promise<Response> {
  const mode = params.get('mode');
  if (!isMode(mode)) return fail(400, 'bad-mode', 'Choose a game to see its board.');
  const period: Period = params.get('period') === 'week' ? 'week' : 'all';
  const week = isoWeek(deps.now());
  const hit = await deps.kv.get(boardKey(mode, period, week));
  const out: BoardResponse = { mode, period, entries: ranked(hit?.value), ...(period === 'week' ? { week } : {}) };
  return json(200, out, 'public, max-age=10');
}
