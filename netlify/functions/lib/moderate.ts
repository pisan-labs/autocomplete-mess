/**
 * Removing a name from the boards (owner, 21 December 2026: the owner removes
 * bad names until an admin page exists). scripts/remove-name.mts runs this
 * against the live store; DEPLOY.md, "Removing a name", says how.
 *
 * It frees the name, takes every entry under it off every board (all modes,
 * all time and the weeks kept), and clears the name from its holder's record,
 * so their next score asks for a new name. Their streak numbers stay in their
 * record; only the boards lose them.
 */
import { nameKey } from '../../../src/shared/name';
import { asBoard } from './board';
import { update, type KV } from './store';

export interface Removed {
  name: string;
  /** Boards an entry was taken off. */
  boards: string[];
  /** The name was reserved, and is now free. */
  freed: boolean;
}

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
  if (slot) await kv.delete(`name/${key}`);
  return { name, boards: boards.sort(), freed: slot !== null };
}
