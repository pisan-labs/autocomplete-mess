/**
 * Tidying of the store, every hour (netlify/functions/cleanup.mts), in this
 * order, so what matters most is done first if time runs short:
 * 1. the random value of every hour gone by, then that hour's counters
 *    (limits.ts): the counters are made from internet addresses, and once the
 *    hour's value is gone they cannot be turned back, so it goes first (one
 *    key an hour); none outlives its hour by more than about an hour (AM.8,
 *    AM.29);
 * 2. weekly boards more than KEEP_WEEKS weeks old (only this week's is shown);
 * 3. runs from before yesterday (UTC): a game left open that long is over,
 *    so no game is kept more than two days.
 *
 * Deletes go BATCH at a time, and the work stops at BUDGET_MS, well inside
 * Netlify's 30 seconds for a scheduled function: no listing starts after it
 * either. What is left is counted (or, for a listing not made, named) and
 * done by the next hour's run (AM.9, AM.29). All-time boards, names, players
 * and their records of sentences shown are never removed here.
 */
import { isoWeek } from './board';
import type { KV } from './store';

export const KEEP_WEEKS = 2;
export const BATCH = 25;
export const BUDGET_MS = 20_000;

export interface Cleaned {
  rates: number;
  weeks: number;
  runs: number;
  /** Old keys not reached before the time ran out. */
  left: number;
  /** Prefixes not even listed before the time ran out. */
  unlisted: string[];
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

/** `elapsedMs` is how long this run has taken so far; the real clock unless a test gives one. */
export async function cleanup(kv: KV, now: Date, elapsedMs?: () => number): Promise<Cleaned> {
  const t0 = Date.now();
  const elapsed = elapsedMs ?? (() => Date.now() - t0);
  const hour = now.toISOString().slice(0, 13).replace(/[-T]/g, '');
  const yesterday = day(new Date(now.getTime() - 86_400_000));
  const oldestWeek = isoWeek(new Date(now.getTime() - KEEP_WEEKS * 7 * 86_400_000));
  const done: Cleaned = { rates: 0, weeks: 0, runs: 0, left: 0, unlisted: [] };

  async function sweep(prefix: string, old: (key: string) => boolean, field: 'rates' | 'weeks' | 'runs'): Promise<void> {
    if (elapsed() > BUDGET_MS) {
      done.unlisted.push(prefix);
      return;
    }
    const doomed = (await kv.keys(prefix)).filter(old);
    for (let i = 0; i < doomed.length; i += BATCH) {
      if (elapsed() > BUDGET_MS) {
        done.left += doomed.length - i;
        return;
      }
      const batch = doomed.slice(i, i + BATCH);
      await Promise.all(batch.map((k) => kv.delete(k)));
      done[field] += batch.length;
    }
  }

  // salt/<yyyymmddhh> first, then rate/<yyyymmddhh>/<counter>/<who>[/<shard>]
  await sweep('salt/', (k) => k.split('/')[1] < hour, 'rates');
  await sweep('rate/', (k) => k.split('/')[1] < hour, 'rates');
  // board/<mode>/week/<yyyy-Www>; ISO week strings sort in time order.
  await sweep('board/', (k) => k.split('/')[2] === 'week' && k.split('/')[3] < oldestWeek, 'weeks');
  // run/<yyyymmdd>/<id>
  await sweep('run/', (k) => k.split('/')[1] < yesterday, 'runs');
  return done;
}
