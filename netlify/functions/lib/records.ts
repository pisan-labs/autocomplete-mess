/**
 * A player's records, shared by the API (handler.ts) and the hourly cleanup
 * (cleanup.ts): the record with the name and best streaks (`player/<id>`),
 * the record of sentences shown in each game (`seen/<id>/<mode>`), the name's
 * reservation (`name/<key>`), and the board entries. `forgetOne` removes all
 * of them for one id (Forget me, Delete my account); `forgetMany` removes a
 * batch of ids that have not played for RETAIN_MONTHS (the morning cleanup
 * runs; review of main, AM.13).
 */
import { MODES, type Mode } from '../../../src/shared/api';
import { nameKey } from '../../../src/shared/name';
import { asBoard, boardKey, isoWeek, withoutPlayer, withoutPlayers } from './board';
import { update, type KV } from './store';

/** Past weekly boards kept besides this week's (only this week's is shown). */
export const KEEP_WEEKS = 2;

/**
 * Names, streaks, board entries and records of sentences shown are deleted
 * this many months after their id last played (owner, 22 December 2026:
 * "12 months retention").
 */
export const RETAIN_MONTHS = 12;

/**
 * How long the note that an account is being deleted (`deleted/<account>`,
 * `{ v, at }`) holds it: long past the platform's second or so between this
 * game's answer and the sign-in's deletion. While it holds, a start, a score
 * or a sign-in writes nothing under the account (AM.73).
 */
export const DELETION_HOLD_MS = 15 * 60_000;

export const deletedKey = (account: string): string => `deleted/${account}`;

/** Whether a deletion note (absent: undefined or null) still holds at `now`; one with no readable time holds until the cleanup takes it. */
export function stillHeld(value: unknown, now: number): boolean {
  if (value === undefined || value === null) return false;
  const at = typeof value === 'object' ? Date.parse(String((value as { at?: unknown }).at)) : NaN;
  return Number.isNaN(at) || now - at < DELETION_HOLD_MS;
}

export interface PlayerRecord {
  v: 1;
  name: string | null;
  best: Partial<Record<Mode, number>>;
  createdAt: string;
  /** When the record last changed (a score, a merge). */
  updatedAt: string;
  /**
   * When the id last finished a game that went on the board: what the 12
   * months count from. A merge keeps the later of the two, so a sign-in alone
   * does not restart the clock (AM.52). Records from before it was kept use
   * updatedAt.
   */
  playedAt?: string;
}

export function asPlayer(x: unknown): PlayerRecord | null {
  if (!x || typeof x !== 'object') return null;
  const p = x as Record<string, unknown>;
  if (!(typeof p.name === 'string' || p.name === null) || !p.best || typeof p.best !== 'object') return null;
  const best: Partial<Record<Mode, number>> = {};
  for (const m of MODES) {
    const n = (p.best as Record<string, unknown>)[m];
    if (typeof n === 'number') best[m] = n;
  }
  return {
    v: 1,
    name: p.name as string | null,
    best,
    createdAt: String(p.createdAt),
    updatedAt: String(p.updatedAt),
    ...(typeof p.playedAt === 'string' ? { playedAt: p.playedAt } : {}),
  };
}

/** When the id behind this record last played (ms), or null when the record has no readable time. */
export function lastPlayed(p: PlayerRecord): number | null {
  const t = Date.parse(p.playedAt ?? p.updatedAt);
  return Number.isFinite(t) ? t : null;
}

/** The later of two ISO times, either of which may be missing; null when both are. */
export function later(a: string | undefined | null, b: string | undefined | null): string | null {
  const ta = a ? Date.parse(a) : NaN;
  const tb = b ? Date.parse(b) : NaN;
  if (!Number.isFinite(ta)) return Number.isFinite(tb) ? b! : null;
  if (!Number.isFinite(tb)) return a!;
  return ta >= tb ? a! : b!;
}

export function ownerOf(x: unknown): string | null {
  return x && typeof x === 'object' && typeof (x as { player?: unknown }).player === 'string' ? (x as { player: string }).player : null;
}

export function seenKey(player: string, mode: Mode): string {
  return `seen/${player}/${mode}`;
}

export function idsOf(x: unknown): string[] {
  const ids = x && typeof x === 'object' ? (x as { ids?: unknown }).ids : undefined;
  return Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string') : [];
}

/** When a record of sentences shown was last written (ms), or null for one written before it carried the time. */
export function seenAt(x: unknown): number | null {
  const at = x && typeof x === 'object' ? (x as { at?: unknown }).at : undefined;
  const t = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? t : null;
}

/** The moment before which an id that has not played is deleted. */
export function retainedSince(now: Date): number {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - RETAIN_MONTHS);
  return d.getTime();
}

/** Frees a name this player held, so someone else may take it. */
export async function releaseName(kv: KV, name: string, player: string): Promise<void> {
  const key = `name/${nameKey(name)}`;
  const hit = await kv.get(key);
  if (hit && ownerOf(hit.value) === player) await kv.delete(key);
}

/** Every board that can hold an entry: each mode's all-time board and the weeks the cleanup keeps (an hour's lag included). */
export function boardsKept(now: Date): string[] {
  const weeks = new Set<string>();
  for (let back = 0; back <= KEEP_WEEKS + 1; back++) weeks.add(isoWeek(new Date(now.getTime() - back * 7 * 86_400_000)));
  return MODES.flatMap((mode) => [boardKey(mode, 'all', ''), ...[...weeks].map((w) => boardKey(mode, 'week', w))]);
}

/**
 * Removes one player id everywhere (Forget me, Delete my account): its board
 * entries first, then its records of sentences shown, then the names its
 * entries and record went under (one per name, AM.66), and its record last.
 * So a name is free only once its entries are gone, and a failure part-way
 * frees no name and leaves the record for a retry to find (AM.67). Every
 * board is read even when no record is found: a score that crossed the
 * morning cleanup runs can leave an entry with no record (AM.54). `onBoard`
 * is whether it had a record or an entry.
 */
export async function forgetOne(kv: KV, id: string, now: Date): Promise<{ removed: boolean; onBoard: boolean }> {
  const recordKey = `player/${id}`;
  const record = await kv.get(recordKey);
  // One spelling per name: two spellings of one name share its reservation, and freeing it twice could free another's (AM.66).
  const names = new Map<string, string>();
  const held = asPlayer(record?.value)?.name;
  if (held) names.set(nameKey(held), held);
  // The boards together (different keys), then the records of sentences together, then the names, and the record last (AM.61, AM.67).
  const boards = await Promise.all(
    boardsKept(now).map((key) =>
      update(kv, key, (cur) => {
        for (const e of asBoard(cur).entries) if (e.player === id && !names.has(nameKey(e.name))) names.set(nameKey(e.name), e.name);
        return withoutPlayer(cur, id);
      }),
    ),
  );
  const entries = boards.some((r) => r.written);
  const seen = await Promise.all(
    MODES.map(async (mode) => {
      const key = seenKey(id, mode);
      if (!(await kv.get(key))) return false;
      await kv.delete(key);
      return true;
    }),
  );
  await Promise.all([...names.values()].map((name) => releaseName(kv, name, id)));
  const removed = entries || seen.some(Boolean);
  if (record) await kv.delete(recordKey);
  return { removed: removed || !!record, onBoard: entries || !!record };
}

/** One id the morning cleanup removes: its name, and its records of sentences shown that exist. */
export interface Leaving {
  id: string;
  name: string | null;
  seen: string[];
}

/**
 * Removes a batch of ids that have not played for RETAIN_MONTHS (cleanup.ts),
 * together, so each all-time board is written once a batch and by one writer
 * (AM.50): their entries first, then their records of sentences shown, then
 * their names, and their records last, so a failure part-way frees no name
 * and leaves each record for the next run. Weekly boards are left: an entry
 * there is from the last three weeks, and its id has played since.
 */
export async function forgetMany(kv: KV, leaving: readonly Leaving[]): Promise<void> {
  if (!leaving.length) return;
  const ids = new Set(leaving.map((l) => l.id));
  await Promise.all(MODES.map((mode) => update(kv, boardKey(mode, 'all', ''), (cur) => withoutPlayers(cur, ids))));
  await Promise.all(leaving.flatMap((l) => l.seen.map((key) => kv.delete(key))));
  await Promise.all(leaving.map((l) => (l.name ? releaseName(kv, l.name, l.id) : undefined)));
  await Promise.all(leaving.map((l) => kv.delete(`player/${l.id}`)));
}
