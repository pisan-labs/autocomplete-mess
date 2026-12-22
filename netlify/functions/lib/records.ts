/**
 * A player's records, shared by the API (handler.ts) and the hourly cleanup
 * (cleanup.ts): the record with the name and best streaks (`player/<id>`),
 * the record of sentences shown in each game (`seen/<id>/<mode>`), the name's
 * reservation (`name/<key>`), and the board entries. `forgetOne` removes all
 * of them for one id: Forget me, Delete my account, and the cleanup when an
 * id has not played for RETAIN_MONTHS (review of main, AM.13).
 */
import { MODES, type Mode } from '../../../src/shared/api';
import { nameKey } from '../../../src/shared/name';
import { boardKey, isoWeek, withoutPlayer } from './board';
import { update, type KV } from './store';

/** Past weekly boards kept besides this week's (only this week's is shown). */
export const KEEP_WEEKS = 2;

/**
 * Names, streaks, board entries and records of sentences shown are deleted
 * this many months after their id last played (owner, 22 December 2026:
 * "12 months retention").
 */
export const RETAIN_MONTHS = 12;

export interface PlayerRecord {
  v: 1;
  name: string | null;
  best: Partial<Record<Mode, number>>;
  createdAt: string;
  updatedAt: string;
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
  return { v: 1, name: p.name as string | null, best, createdAt: String(p.createdAt), updatedAt: String(p.updatedAt) };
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

/** Removes one player id everywhere: its name, its board entries, its record and its records of sentences shown. */
export async function forgetOne(kv: KV, id: string, now: Date): Promise<{ removed: boolean; record: boolean }> {
  const recordKey = `player/${id}`;
  const record = await kv.get(recordKey);
  const held = asPlayer(record?.value);
  if (held?.name) await releaseName(kv, held.name, id);
  let removed = false;
  // A score writes the player's record before any board, so no record means no entry anywhere.
  if (record) {
    for (const key of boardsKept(now)) {
      removed = (await update(kv, key, (cur) => withoutPlayer(cur, id))).written || removed;
    }
    await kv.delete(recordKey);
  }
  for (const mode of MODES) {
    const key = seenKey(id, mode);
    if (await kv.get(key)) {
      await kv.delete(key);
      removed = true;
    }
  }
  return { removed, record: !!record };
}
