/**
 * What the browser and the function say to each other (netlify/functions/lib/handler.ts).
 * A puzzle's answer reaches the browser only after the guess that ends it.
 *
 * Four modes (owner, 21 December 2026): two decks (sayings, text messages)
 * times two ways to answer (type it, pick it from four). Each mode has its
 * own leaderboards, all time and this week.
 */

export type Deck = 'sayings' | 'texts';
export type Style = 'type' | 'pick';
export type Mode = `${Deck}-${Style}`;
export const DECKS: readonly Deck[] = ['sayings', 'texts'];
export const STYLES: readonly Style[] = ['type', 'pick'];
export const MODES: readonly Mode[] = ['sayings-type', 'sayings-pick', 'texts-type', 'texts-pick'];

export function isMode(x: unknown): x is Mode {
  return typeof x === 'string' && (MODES as readonly string[]).includes(x);
}

export function modeOf(deck: Deck, style: Style): Mode {
  return `${deck}-${style}`;
}

export function splitMode(mode: Mode): { deck: Deck; style: Style } {
  const [deck, style] = mode.split('-') as [Deck, Style];
  return { deck, style };
}

export type Level = 1 | 2 | 3;

export interface PuzzleView {
  id: string;
  /** The sentence, as autocorrect mangled it. */
  mess: string;
  words: number;
  level: Level;
  /** Pick it only: four sentences, one of them right. */
  choices?: string[];
}

export interface StartResponse {
  runId: string;
  mode: Mode;
  streak: 0;
  puzzle: PuzzleView;
  /** How many sentences the deck has: a run that solves them all ends as a perfect run. */
  poolSize: number;
  /**
   * The run counts under the HintWise account (the session was checked, and
   * this browser's records moved to it first); false when it counts under
   * this browser, signed out or because the sign-in could not be checked.
   */
  asAccount: boolean;
}

export type GuessResponse =
  /** `next` is null when every sentence has been solved: the run is over, perfect. */
  | { result: 'correct'; streak: number; answer: string; next: PuzzleView | null }
  /** Type it only: a slip away, one more try at this sentence. */
  | { result: 'close'; streak: number }
  /** The run is over; `streak` is final. */
  | { result: 'wrong'; streak: number; answer: string; mess: string };

export type Period = 'all' | 'week';

/** What the public sees of an entry: no player id, and no time (the page says only the name is shown). */
export interface BoardEntry {
  rank: number;
  name: string;
  best: number;
}

export interface BoardResponse {
  mode: Mode;
  period: Period;
  /** The ISO week shown, e.g. "2026-W52", for the weekly board. */
  week?: string;
  entries: BoardEntry[];
}

/** After a score or a "forget me": both boards of a mode as they now stand. */
export interface BoardsAfter {
  mode: Mode;
  week: string;
  board: BoardEntry[];
  weekBoard: BoardEntry[];
}

export interface ScoreResult extends BoardsAfter {
  name: string;
  /** This run's streak. */
  streak: number;
  /** The player's best ever in this mode. */
  best: number;
  /** Place on each board after this run, or null when not in the top shown. */
  rank: number | null;
  weekRank: number | null;
}

export interface ForgetResult {
  /** Anything was removed. */
  forgotten: boolean;
  /** This player had a name and streaks (a record); false when only a record of sentences shown was removed. */
  onBoard: boolean;
  /** The board asked for, as it now stands: read from the store, so no cached copy shows the name still there. */
  board?: BoardEntry[];
}

/** The player's name and best streak in each mode they have played. */
export interface MeResult {
  name: string | null;
  best: Partial<Record<Mode, number>>;
}

/** Everything stored for the player (Download my data); it changes nothing. */
export interface MineResult extends MeResult {
  /** When the player's record was made and last changed (UTC, ISO 8601), or null with no record. */
  createdAt: string | null;
  updatedAt: string | null;
  /** When the player last put a game on the board: the 12 months of the name and streaks count from then (AM.58). */
  playedAt: string | null;
  /** When the name was taken (or taken over at a sign-in), as its reservation stores it (AM.63). */
  nameTakenAt: string | null;
  /** The ids of the sentences shown in each game, in the record that keeps them from coming back. */
  shown: Partial<Record<Mode, string[]>>;
  /** When each game's record was last written (UTC, ISO 8601): its 12 months count from then (AM.51). */
  shownAt: Partial<Record<Mode, string>>;
  /** Each board entry: where, the place among the top shown (or null), and when the streak was set. */
  entries: { mode: Mode; period: Period; week?: string; name: string; best: number; at: string; rank: number | null }[];
  /** When this browser's records moved to a HintWise account (UTC, ISO 8601), while that note is kept (two days at most), else null. */
  movedAt: string | null;
}

export interface ApiError {
  error: string;
  message: string;
}

export function deckOfMode(mode: Mode): Deck {
  return splitMode(mode).deck;
}
