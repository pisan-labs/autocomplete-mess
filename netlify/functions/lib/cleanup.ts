/**
 * Daily tidying of the store (netlify/functions/cleanup.mts):
 * - runs from before yesterday (UTC): a game left open that long is over;
 * - the hourly new-game counters from before the current hour;
 * - weekly boards more than KEEP_WEEKS weeks old.
 * All-time boards, names and players are never removed here.
 */
import { isoWeek } from './board';
import type { KV } from './store';

export const KEEP_WEEKS = 8;

function day(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

export async function cleanup(kv: KV, now: Date): Promise<{ runs: number; rates: number; weeks: number }> {
  const yesterday = day(new Date(now.getTime() - 86_400_000));
  const hour = now.toISOString().slice(0, 13).replace(/[-T]/g, '');
  const oldestWeek = isoWeek(new Date(now.getTime() - KEEP_WEEKS * 7 * 86_400_000));
  const counts = { runs: 0, rates: 0, weeks: 0 };

  for (const key of await kv.keys('run/')) {
    // run/<yyyymmdd>/<id>
    if (key.split('/')[1] < yesterday) {
      await kv.delete(key);
      counts.runs++;
    }
  }
  for (const key of await kv.keys('rate/')) {
    // rate/<yyyymmddhh>/<who>
    if (key.split('/')[1] < hour) {
      await kv.delete(key);
      counts.rates++;
    }
  }
  for (const key of await kv.keys('board/')) {
    // board/<mode>/week/<yyyy-Www>; ISO week strings sort in time order.
    const parts = key.split('/');
    if (parts[2] === 'week' && parts[3] < oldestWeek) {
      await kv.delete(key);
      counts.weeks++;
    }
  }
  return counts;
}
