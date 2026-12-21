/**
 * Removing a name from the boards (owner, 21 December 2026: the owner removes
 * bad names until an admin page exists). scripts/remove-name.mts runs this
 * against the live store; DEPLOY.md, "Removing a name", says how.
 *
 * It takes every entry under the name off every board (all modes, all time
 * and the weeks kept), clears the name from its holder's record, and keeps
 * the name refused: its slot stays, held by nobody, so neither its holder's
 * browser (which keeps the name and sends it again by itself) nor anyone
 * else can put it back (review of main, AM.3). Their next score asks for a
 * new name. Their streak numbers stay in their record; only the boards lose
 * them. `allowName` lets a removed name be used again.
 */
import { nameKey } from '../../../src/shared/name';
import { asBoard } from './board';
import { update, type KV } from './store';

export interface Removed {
  name: string;
  /** Boards an entry was taken off. */
  boards: string[];
  /** Someone held the name; they hold it no longer. */
  held: boolean;
}

/** What a removed name's slot holds: no player, so nobody can take it. */
export const REMOVED = { v: 1, removed: true } as const;

export async function removeName(kv: KV, name: string): Promise<Removed> {
  const key = nameKey(name);
  if (!key) throw new Error('Give the name as it shows on the board.');
  const slot = await kv.get(`name/${key}`);
  const holder = slot && typeof (slot.value as { player?: unknown }).player === 'string' ? (slot.value as { player: string }).player : null;
  const boards: string[] = [];
  for (const boardKey of await kv.keys('board/')) {
    const r = await update(kv, boardKey, (cur) => {
      const b = asBoard(cur);
      const kept = b.entries.filter((e) => nameKey(e.name) !== key && e.player !== holder);
      return kept.length === b.entries.length ? undefined : { v: 1 as const, entries: kept };
    });
    if (r.written) boards.push(boardKey);
  }
  if (holder) {
    await update(kv, `player/${holder}`, (cur) =>
      cur && typeof cur === 'object' ? { ...(cur as Record<string, unknown>), name: null } : undefined,
    );
  }
  await update(kv, `name/${key}`, () => REMOVED);
  return { name, boards: boards.sort(), held: holder !== null };
}

/** Lets a removed name be used again; false when it was not removed. */
export async function allowName(kv: KV, name: string): Promise<boolean> {
  const key = nameKey(name);
  if (!key) throw new Error('Give the name as it shows on the board.');
  const slot = await kv.get(`name/${key}`);
  if (!slot || (slot.value as { removed?: unknown }).removed !== true) return false;
  await kv.delete(`name/${key}`);
  return true;
}
