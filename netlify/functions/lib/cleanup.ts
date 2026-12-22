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
 *    so no game is kept more than two days;
 * 4. the notes that a browser's records moved to an account, by the same
 *    rule: a note is there only for a game the browser began before it was
 *    written, and that game is gone by then (sign-in review, AM.39). The day
 *    is in the note, not its key, so each is read; one that cannot be read
 *    goes. Each run starts reading at a random place in the list, so when
 *    there are more notes than one run can read, every note is still reached
 *    within a few runs (AM.49);
 * 5. once a day (the run at RETENTION_HOUR, UTC), what has not been used for
 *    RETAIN_MONTHS (owner, 22 December 2026: 12 months; review of main,
 *    AM.13): each record of sentences shown last written before then, and
 *    each player whose record and records of sentences shown are all older,
 *    with their name, its reservation and their board entries (records.ts,
 *    forgetOne). A record of sentences shown written before it carried a time
 *    is given the time of the run, so nothing goes early. These are read from
 *    a random place in the list too.
 *
 * Deletes go BATCH at a time, and the work stops at BUDGET_MS, well inside
 * Netlify's 30 seconds for a scheduled function: no listing starts after it
 * either. What is left is counted (or, for a listing not made, named) and
 * done by the next run (AM.9, AM.29). All-time boards and the names the owner
 * removed are never removed here.
 */
import { MODES } from '../../../src/shared/api';
import { isoWeek } from './board';
import { asPlayer, forgetOne, KEEP_WEEKS, retainedSince, seenAt, seenKey } from './records';
import { update, type KV } from './store';

export { KEEP_WEEKS, RETAIN_MONTHS } from './records';
export const BATCH = 25;
export const BUDGET_MS = 20_000;
/** The hour (UTC) of the day's run that also deletes what has not been used for RETAIN_MONTHS. */
export const RETENTION_HOUR = 3;

export interface Cleaned {
  rates: number;
  weeks: number;
  runs: number;
  notes: number;
  /** Players not seen for RETAIN_MONTHS, removed everywhere (the day's run only). */
  players: number;
  /** Records of sentences shown not written for RETAIN_MONTHS (the day's run only). */
  seen: number;
  /** Old keys not reached before the time ran out (notes: those not yet read). */
  left: number;
  /** Prefixes not even listed before the time ran out. */
  unlisted: string[];
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

/** The UTC day a note of moved records was written, or null when it cannot be read. */
function noteDay(v: unknown): string | null {
  const at = v && typeof v === 'object' ? (v as { at?: unknown }).at : undefined;
  const t = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? day(new Date(t)) : null;
}

/**
 * `elapsedMs` is how long this run has taken so far; the real clock unless a test gives one.
 * `random` picks where the notes are first read (AM.49); Math.random unless a test gives one.
 */
export async function cleanup(kv: KV, now: Date, elapsedMs?: () => number, random: () => number = Math.random): Promise<Cleaned> {
  const t0 = Date.now();
  const elapsed = elapsedMs ?? (() => Date.now() - t0);
  const hour = now.toISOString().slice(0, 13).replace(/[-T]/g, '');
  const yesterday = day(new Date(now.getTime() - 86_400_000));
  const oldestWeek = isoWeek(new Date(now.getTime() - KEEP_WEEKS * 7 * 86_400_000));
  const done: Cleaned = { rates: 0, weeks: 0, runs: 0, notes: 0, players: 0, seen: 0, left: 0, unlisted: [] };

  /** `old` decides from the key alone, or, given `byValue`, from the value read in batches. */
  async function sweep(prefix: string, old: (key: string) => boolean, field: 'rates' | 'weeks' | 'runs' | 'notes', byValue?: (value: unknown) => boolean): Promise<void> {
    if (elapsed() > BUDGET_MS) {
      done.unlisted.push(prefix);
      return;
    }
    let doomed = (await kv.keys(prefix)).filter(old);
    if (byValue && doomed.length > 1) {
      // Read from a random place on, round to the start: the young notes at the top no longer hide the old ones behind.
      const from = Math.floor(random() * doomed.length) % doomed.length;
      doomed = [...doomed.slice(from), ...doomed.slice(0, from)];
    }
    for (let i = 0; i < doomed.length; i += BATCH) {
      if (elapsed() > BUDGET_MS) {
        done.left += doomed.length - i;
        return;
      }
      let batch = doomed.slice(i, i + BATCH);
      if (byValue) {
        const values = await Promise.all(batch.map((k) => kv.get(k)));
        batch = batch.filter((_, j) => values[j] !== null && byValue(values[j]!.value));
      }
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
  // moved/<device>: { v, to, at }
  await sweep('moved/', () => true, 'notes', (v) => {
    const written = noteDay(v);
    return written === null || written < yesterday;
  });
  if (now.getUTCHours() === RETENTION_HOUR) {
    const since = retainedSince(now);
    // player/<id>: gone with everything else of that id, when neither it nor any record of sentences shown is newer.
    await visit('player/', 'players', async (key, value) => {
      const id = key.slice('player/'.length);
      const updated = Date.parse(asPlayer(value)?.updatedAt ?? '');
      if (!Number.isFinite(updated) || updated >= since) return false;
      for (const mode of MODES) {
        const s = await kv.get(seenKey(id, mode));
        if (s && (seenAt(s.value) ?? Infinity) >= since) return false;
      }
      await forgetOne(kv, id, now);
      return true;
    });
    // seen/<id>/<mode>: { v, ids, at }
    await visit('seen/', 'seen', async (key, value) => {
      const at = seenAt(value);
      if (at === null) {
        // Written before records carried a time: counted from now.
        await update(kv, key, (cur) => (cur === null || seenAt(cur) !== null ? undefined : { ...(cur as object), at: now.toISOString() }));
        return false;
      }
      if (at >= since) return false;
      await kv.delete(key);
      return true;
    });
  }
  return done;

  /** Reads every key under `prefix` in batches, from a random place on, and lets `act` remove it (true) or keep it. */
  async function visit(prefix: string, field: 'players' | 'seen', act: (key: string, value: unknown) => Promise<boolean>): Promise<void> {
    if (elapsed() > BUDGET_MS) {
      done.unlisted.push(prefix);
      return;
    }
    let keys = await kv.keys(prefix);
    if (keys.length > 1) {
      const from = Math.floor(random() * keys.length) % keys.length;
      keys = [...keys.slice(from), ...keys.slice(0, from)];
    }
    for (let i = 0; i < keys.length; i += BATCH) {
      if (elapsed() > BUDGET_MS) {
        done.left += keys.length - i;
        return;
      }
      const batch = keys.slice(i, i + BATCH);
      const values = await Promise.all(batch.map((k) => kv.get(k)));
      const removed = await Promise.all(batch.map((k, j) => (values[j] === null ? false : act(k, values[j]!.value))));
      done[field] += removed.filter(Boolean).length;
    }
  }
}
