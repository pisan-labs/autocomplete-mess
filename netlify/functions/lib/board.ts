/**
 * The leaderboards: for each mode, all time and this week (ISO weeks, from
 * Monday 00:00 UTC). Each is one stored value holding each player's best streak, kept to
 * the top BOARD_KEEP and shown to the top BOARD_SHOW.
 *
 * A player is the sha256 of their device token (handler.ts). It is stored
 * so a player's entry can be raised, renamed or removed, and never leaves
 * the server: the public view has rank, name and best. When each streak was
 * set is kept for ties and the player's own download, and not shown.
 *
 * Order: longer streak first; on a tie, whoever reached it first.
 */
import type { BoardEntry, Mode, Period } from '../../../src/shared/api';

export interface StoredEntry {
  player: string;
  name: string;
  best: number;
  at: string;
}

export interface Board {
  v: 1;
  entries: StoredEntry[];
}

export const BOARD_KEEP = 100;
export const BOARD_SHOW = 20;

/** The ISO 8601 week of a moment, in UTC: "2026-W52". */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  // The week belongs to the year of its Thursday.
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Where a board is stored: `board/<mode>/all`, or `board/<mode>/week/<week>`. */
export function boardKey(mode: Mode, period: Period, week: string): string {
  return period === 'all' ? `board/${mode}/all` : `board/${mode}/week/${week}`;
}

function isEntry(x: unknown): x is StoredEntry {
  if (!x || typeof x !== 'object') return false;
  const e = x as Record<string, unknown>;
  return typeof e.player === 'string' && typeof e.name === 'string' && typeof e.best === 'number' && typeof e.at === 'string';
}

/** A stored board, or an empty one for anything else (absent or damaged). */
export function asBoard(x: unknown): Board {
  if (!x || typeof x !== 'object' || !Array.isArray((x as Board).entries)) return { v: 1, entries: [] };
  return { v: 1, entries: (x as Board).entries.filter(isEntry) };
}

function byRank(a: StoredEntry, b: StoredEntry): number {
  return b.best - a.best || a.at.localeCompare(b.at) || a.name.localeCompare(b.name);
}

function sorted(entries: StoredEntry[]): StoredEntry[] {
  return [...entries].sort(byRank).slice(0, BOARD_KEEP);
}

/**
 * The board with this player's streak, or undefined when nothing changes:
 * a streak no better than their best leaves their entry as it is (except a
 * new name), and one that doesn't make the top BOARD_KEEP is not added.
 */
export function withScore(current: unknown, entry: StoredEntry): Board | undefined {
  const board = asBoard(current);
  const mine = board.entries.find((e) => e.player === entry.player);
  if (mine) {
    const better = entry.best > mine.best;
    if (!better && mine.name === entry.name) return undefined;
    const updated = better ? entry : { ...mine, name: entry.name };
    return { v: 1, entries: sorted(board.entries.map((e) => (e === mine ? updated : e))) };
  }
  const next = sorted([...board.entries, entry]);
  return next.some((e) => e.player === entry.player) ? { v: 1, entries: next } : undefined;
}

/** The board without this player, or undefined when they weren't on it. */
export function withoutPlayer(current: unknown, player: string): Board | undefined {
  const board = asBoard(current);
  if (!board.entries.some((e) => e.player === player)) return undefined;
  return { v: 1, entries: board.entries.filter((e) => e.player !== player) };
}

/** The board without any of these players' entries, or undefined when none is on it (the morning cleanup runs, AM.50). */
export function withoutPlayers(current: unknown, players: ReadonlySet<string>): Board | undefined {
  const board = asBoard(current);
  if (!board.entries.some((e) => players.has(e.player))) return undefined;
  return { v: 1, entries: board.entries.filter((e) => !players.has(e.player)) };
}

/** The board with this player's entry renamed, or undefined when no change. */
export function withName(current: unknown, player: string, name: string): Board | undefined {
  const board = asBoard(current);
  const mine = board.entries.find((e) => e.player === player);
  if (!mine || mine.name === name) return undefined;
  return { v: 1, entries: board.entries.map((e) => (e === mine ? { ...e, name } : e)) };
}

/** The public view: the top `show`, ranked from 1, without player ids. */
export function ranked(current: unknown, show = BOARD_SHOW): BoardEntry[] {
  return sorted(asBoard(current).entries)
    .slice(0, show)
    .map((e, i) => ({ rank: i + 1, name: e.name, best: e.best }));
}

/** The player's place among the top `show`, or null. */
export function rankOf(current: unknown, player: string, show = BOARD_SHOW): number | null {
  const i = sorted(asBoard(current).entries).findIndex((e) => e.player === player);
  return i >= 0 && i < show ? i + 1 : null;
}

/**
 * The board with one player's entry moved to another (a device's streaks
 * joining the account that signed in on it), or undefined when `from` has
 * no entry. If both have one, the better streak stays (on a tie, the
 * earlier). The entry takes `name`.
 */
export function withMerged(current: unknown, from: string, to: string, name: string): Board | undefined {
  const board = asBoard(current);
  const moving = board.entries.find((e) => e.player === from);
  if (!moving) return undefined;
  const staying = board.entries.find((e) => e.player === to);
  const better = staying && byRank(staying, moving) <= 0 ? staying : moving;
  const others = board.entries.filter((e) => e.player !== from && e.player !== to);
  return { v: 1, entries: sorted([...others, { ...better, player: to, name }]) };
}
