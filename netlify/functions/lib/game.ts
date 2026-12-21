/**
 * The rules of a run, as pure functions of the run and the puzzle: the
 * handler (handler.ts) reads and writes the store around them.
 *
 * - A run plays one mode: a deck (sayings or texts) and a way to answer
 *   (type it, or pick it from four). Each mode has its own pool of sentences
 *   (owner, 21 December 2026: "the sentences for multiple choice and type it
 *   should be separate so no extra advantage to people who play them").
 * - It shows one sentence at a time and never repeats one.
 * - The streak decides how hard the next sentence is: level 1 for a streak
 *   of 0 to 4, level 2 for 5 to 11, level 3 from 12. When a level runs out
 *   in this run, the nearest level with sentences left is used.
 * - Within that level it prefers sentences this player has not been shown
 *   in any earlier game of the mode (`avoid`, their record). A sentence joins
 *   the record the moment it is shown, so leaving a game counts as playing
 *   it (review of main, AM.17). Each level is its own cycle: once every
 *   sentence of a level has been shown, that level starts again (AM.18).
 * - A correct answer adds one to the streak. In Type it, a close guess gets
 *   one more try at that sentence. A wrong answer, or giving up, ends the run.
 * - Solving every sentence in the deck ends the run as a perfect run.
 */
import { splitMode, type Deck, type GuessResponse, type Level, type Mode, type PuzzleView, type Style } from '../../../src/shared/api';
import { judge, normalize } from './match';

export interface Puzzle {
  id: string;
  deck: Deck;
  /** The one game it belongs to: a sentence is never in both Type it and Pick it. */
  style: Style;
  answer: string;
  /** Other wordings that also count as correct in Type it. */
  accept?: readonly string[];
  mess: string;
  level: Level;
  /** Pick it: the three wrong choices (scripts/make-decoys.mts). */
  decoys?: readonly string[];
}

export interface Run {
  v: 1;
  id: string;
  mode: Mode;
  status: 'playing' | 'over';
  streak: number;
  /** The sentence on screen; null once the run is over. */
  current: string | null;
  /** Pick it: the four choices on screen, in the order shown. */
  choices: string[] | null;
  /** Every sentence shown in this run, the current one included. */
  seen: string[];
  /** Who plays (a hash, as on the boards), or null when unknown; set at the start. */
  player?: string | null;
  /** The player's record of sentences shown in this mode (recordAfter), as of this run's last sentence. */
  avoid?: string[];
  /** Type it: the close-guess retry for the current sentence has been used. */
  closeUsed: boolean;
  startedAt: string;
  endedAt: string | null;
  perfect: boolean;
  /** The final streak has been put on the leaderboard. */
  submitted: boolean;
  /** Who put it there, and under which name, so their own retry can finish the writes. */
  submittedBy?: string;
  submittedName?: string;
  /** The name the player's entries showed before this game, so a retry can finish a rename. */
  submittedOver?: string | null;
}

export const LEVEL_2_FROM = 5;
export const LEVEL_3_FROM = 12;
export const CHOICES = 4;

export function levelFor(streak: number): Level {
  if (streak >= LEVEL_3_FROM) return 3;
  if (streak >= LEVEL_2_FROM) return 2;
  return 1;
}

/** A number in [0, 1), like Math.random; injected so tests are repeatable. */
export type Rng = () => number;

function pickOne<T>(items: readonly T[], rng: Rng): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function deckOf(pool: readonly Puzzle[], deck: Deck): Puzzle[] {
  return pool.filter((p) => p.deck === deck);
}

/** The sentences one mode plays: its deck, and its way to answer. */
export function poolOf(puzzles: readonly Puzzle[], mode: Mode): Puzzle[] {
  const { deck, style } = splitMode(mode);
  return puzzles.filter((p) => p.deck === deck && p.style === style);
}

/**
 * `pool` is one mode's. Never one `seen` in this run. The level comes first:
 * the one the streak calls for, or the nearest with sentences left in this
 * run (a tie goes to the harder: the streak earned it). Within it, one not in
 * `avoid` (the player's record) while any are left.
 */
export function pickNext(pool: readonly Puzzle[], seen: readonly string[], streak: number, rng: Rng, avoid: readonly string[] = []): Puzzle | null {
  const inRun = new Set(seen);
  const notInRun = pool.filter((p) => !inRun.has(p.id));
  if (notInRun.length === 0) return null;
  const want = levelFor(streak);
  const gap = (p: Puzzle) => Math.abs(p.level - want);
  const nearest = Math.min(...notInRun.map(gap));
  const atGap = notInRun.filter((p) => gap(p) === nearest);
  const top = Math.max(...atGap.map((p) => p.level));
  const level = atGap.filter((p) => p.level === top);
  const before = new Set(avoid);
  const fresh = level.filter((p) => !before.has(p.id));
  return pickOne(fresh.length > 0 ? fresh : level, rng);
}

/**
 * The player's record of sentences shown in a mode, once `served` has been
 * shown: ids no longer in the pool dropped, `served` added. `restart` says
 * the pick found nothing new left at `served`'s level (it came from the
 * run's own copy of the record, which the pick used): then that level's cycle
 * starts again, its other ids going except those shown in this run (`inRun`).
 * It is decided by the pick, not read off the stored record, which another
 * game of the mode may have added to since (review, AM.25).
 * The record never holds more than the pool.
 */
export function recordAfter(record: readonly string[], served: Puzzle, pool: readonly Puzzle[], inRun: readonly string[], restart: boolean): string[] {
  const live = new Set(pool.map((p) => p.id));
  let kept = record.filter((id) => live.has(id));
  if (restart) {
    const sameLevel = new Set(pool.filter((p) => p.level === served.level).map((p) => p.id));
    const thisRun = new Set(inRun);
    kept = kept.filter((id) => !sameLevel.has(id) || thisRun.has(id));
  }
  return [...new Set([...kept, served.id])];
}

/** Two records of one mode as one (a device's joining an account's), without ids no longer in the pool. */
export function recordsMerged(a: readonly string[], b: readonly string[], pool: readonly Puzzle[]): string[] {
  const live = new Set(pool.map((p) => p.id));
  return [...new Set([...a, ...b])].filter((id) => live.has(id));
}

export function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** The word positions where the mess differs from the answer. */
export function changedPositions(p: Pick<Puzzle, 'answer' | 'mess'>): number[] {
  const a = words(p.answer);
  const m = words(p.mess);
  return a.map((w, i) => (normalize(w) !== normalize(m[i] ?? '') ? i : -1)).filter((i) => i >= 0);
}

/**
 * The three wrong choices for Pick it: written into data/*.json by
 * scripts/make-decoys.mts (data/README.md says how they are made). They
 * differ from the answer at two places, with a real word at each that is
 * as far from the mess's word as the right word is, so no count of words in
 * common with the mess, or of how often a word is shown, picks the answer
 * (review of main, AM.1). The same sentence always has the same three; only
 * their order changes.
 */
export function decoysFor(p: Puzzle, rng: Rng): string[] {
  if (!p.decoys || p.decoys.length < CHOICES - 1) throw new Error(`Pick it sentence ${p.id} has no wrong choices`);
  return shuffle(p.decoys, rng).slice(0, CHOICES - 1);
}

export function choicesFor(p: Puzzle, rng: Rng): string[] {
  return shuffle([p.answer, ...decoysFor(p, rng)], rng);
}

export function toView(p: Puzzle, choices: string[] | null): PuzzleView {
  const view: PuzzleView = { id: p.id, mess: p.mess, words: words(p.mess).length, level: p.level };
  if (choices) view.choices = choices;
  return view;
}

function choicesForMode(mode: Mode, p: Puzzle, rng: Rng): string[] | null {
  return splitMode(mode).style === 'pick' ? choicesFor(p, rng) : null;
}

export function newRun(id: string, mode: Mode, now: Date, first: Puzzle, rng: Rng, player: string | null = null, avoid: string[] = []): Run {
  return {
    v: 1,
    id,
    mode,
    player,
    avoid,
    status: 'playing',
    streak: 0,
    current: first.id,
    choices: choicesForMode(mode, first, rng),
    seen: [first.id],
    closeUsed: false,
    startedAt: now.toISOString(),
    endedAt: null,
    perfect: false,
    submitted: false,
  };
}

export function isRun(x: unknown): x is Run {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return (
    r.v === 1 &&
    typeof r.id === 'string' &&
    typeof r.mode === 'string' &&
    (r.status === 'playing' || r.status === 'over') &&
    typeof r.streak === 'number' &&
    (typeof r.current === 'string' || r.current === null) &&
    (Array.isArray(r.choices) || r.choices === null) &&
    Array.isArray(r.seen) &&
    (r.avoid === undefined || Array.isArray(r.avoid)) &&
    typeof r.closeUsed === 'boolean' &&
    typeof r.submitted === 'boolean'
  );
}

export interface Step {
  run: Run;
  response: GuessResponse;
}

export type Answer = { kind: 'text'; text: string } | { kind: 'choice'; index: number };

function ended(run: Run, now: Date, perfect: boolean): Run {
  // The snapshot of earlier games is not needed once the run is over.
  return { ...run, status: 'over', current: null, choices: null, closeUsed: false, endedAt: now.toISOString(), perfect, avoid: [] };
}

/**
 * `puzzle` is the run's current sentence. `pickNextFor` is called only after
 * a correct answer, with the run as it stands after it.
 */
export function applyAnswer(
  run: Run,
  puzzle: Puzzle,
  answer: Answer,
  now: Date,
  pickNextFor: (run: Run) => Puzzle | null,
  rng: Rng,
): Step {
  let verdict: 'correct' | 'close' | 'wrong';
  if (answer.kind === 'choice') {
    verdict = run.choices?.[answer.index] === puzzle.answer ? 'correct' : 'wrong';
  } else {
    verdict = judge(answer.text, puzzle, !run.closeUsed);
  }
  if (verdict === 'close') {
    return { run: { ...run, closeUsed: true }, response: { result: 'close', streak: run.streak } };
  }
  if (verdict === 'wrong') return giveUp(run, puzzle, now);
  const solved = { ...run, streak: run.streak + 1, closeUsed: false };
  const next = pickNextFor(solved);
  if (!next) {
    return {
      run: ended(solved, now, true),
      response: { result: 'correct', streak: solved.streak, answer: puzzle.answer, next: null },
    };
  }
  const choices = choicesForMode(run.mode, next, rng);
  return {
    run: { ...solved, current: next.id, choices, seen: [...solved.seen, next.id] },
    response: { result: 'correct', streak: solved.streak, answer: puzzle.answer, next: toView(next, choices) },
  };
}

export function giveUp(run: Run, puzzle: Puzzle, now: Date): Step {
  return {
    run: ended(run, now, false),
    response: { result: 'wrong', streak: run.streak, answer: puzzle.answer, mess: puzzle.mess },
  };
}
