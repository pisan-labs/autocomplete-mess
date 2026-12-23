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
 *    within a few runs (AM.49); and the notes that an account is being
 *    deleted, once DELETION_HOLD_MS (15 minutes) old, or unreadable (AM.73);
 * 5. in the runs at RETENTION_HOURS (UTC), first, the all-time entries of
 *    ids that have no record (a score that crossed a Forget me can leave
 *    one, AM.64), once the latest of an id's entries was set more than
 *    RETAIN_MONTHS ago and its records of sentences shown are missing or as
 *    old (AM.70), each read again just before it goes (AM.68). This is a
 *    bounded read (four boards, at most 400 ids), so it runs before the long
 *    sweeps of point 6 and they cannot starve it (AM.69);
 * 6. in the same runs, what has not been used for
 *    RETAIN_MONTHS (owner, 22 December 2026: 12 months; review of main,
 *    AM.13): each record of sentences shown last written before then, and
 *    each player who last played before then (their record's playedAt, and
 *    every record of sentences shown older too), with their name, its
 *    reservation and their entries on the all-time boards, a batch at a time
 *    (records.ts, forgetMany; AM.50). A record without a readable time is
 *    given the time of the run, so nothing goes early. Each is read again
 *    just before it goes. These are read from a random place in the list
 *    too, and the two kinds take turns at going first (AM.53).
 *
 * Deletes go BATCH at a time, and the work stops at BUDGET_MS, well inside
 * Netlify's 30 seconds for a scheduled function: no listing starts after it
 * either. What is left is counted (or, for a listing not made, named) and
 * done by the next run (AM.9, AM.29). All-time boards and the names the owner
 * removed are never removed here.
 */
import { MODES } from '../../../src/shared/api';
import { asBoard, boardKey, isoWeek } from './board';
import { asPlayer, forgetMany, KEEP_WEEKS, lastPlayed, retainedSince, seenAt, seenKey, stillHeld } from './records';
import { update, type KV, type Versioned } from './store';

export { KEEP_WEEKS, RETAIN_MONTHS } from './records';
export const BATCH = 25;
export const BUDGET_MS = 20_000;
/**
 * The hours (UTC) whose runs also delete what has not been used for
 * RETAIN_MONTHS: six a day, so a store too big for one run is still read
 * through within days (AM.53).
 */
export const RETENTION_HOURS: readonly number[] = [3, 4, 5, 6, 7, 8];

export interface Cleaned {
  rates: number;
  weeks: number;
  runs: number;
  notes: number;
  /** Players not seen for RETAIN_MONTHS, removed everywhere (the morning runs only). */
  players: number;
  /** Records of sentences shown not written for RETAIN_MONTHS (the morning runs only). */
  seen: number;
  /** Keys of batches that failed (a store too busy, say): left for the next run (AM.50). */
  failed: number;
  /** Old keys not reached before the time ran out (notes: those not yet read). */
  left: number;
  /** Prefixes not even listed before the time ran out. */
  unlisted: string[];
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

/** Whether a note carries a readable time. */
function hasTime(v: unknown): boolean {
  return !!v && typeof v === 'object' && Number.isFinite(Date.parse(String((v as { at?: unknown }).at)));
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
  const done: Cleaned = { rates: 0, weeks: 0, runs: 0, notes: 0, players: 0, seen: 0, failed: 0, left: 0, unlisted: [] };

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
  // deleted/<account>: { v, at }, once it no longer holds (or cannot be read).
  await sweep('deleted/', () => true, 'notes', (v) => !stillHeld(v, now.getTime()) || !hasTime(v));
  if (RETENTION_HOURS.includes(now.getUTCHours())) {
    const since = retainedSince(now);
    // Stranded entries first: few reads, and a long sweep below cannot starve them (AM.69).
    await removeStranded(since);
    // Neither kind waits behind the other every day: the order turns over each hour (AM.53).
    const players = () => visit('player/', (batch) => removePlayers(batch, since));
    const records = () => visit('seen/', (batch) => removeRecords(batch, since));
    if (now.getUTCHours() % 2 === 1) {
      await players();
      await records();
    } else {
      await records();
      await players();
    }
  }
  return done;

  /**
   * An all-time entry whose id has no record: a score that crossed a Forget
   * me in another tab can leave one (AM.64). The id goes, with its entries
   * and its name, once the latest of its entries on the four boards was set
   * before `since` (AM.70) and every record of sentences of its id is missing
   * or older too. Each id is read again just before it goes, as in
   * removePlayers: a start or a score in between keeps it (AM.68).
   */
  async function removeStranded(since: number): Promise<void> {
    if (elapsed() > BUDGET_MS) {
      done.unlisted.push('board/*/all');
      return;
    }
    try {
      const boards = await Promise.all(MODES.map((m) => kv.get(boardKey(m, 'all', ''))));
      // Each id's latest entry: one old entry does not take a newer one (AM.70). A time that cannot be read counts as now.
      const latest = new Map<string, { at: number; name: string }>();
      for (const b of boards) {
        for (const e of asBoard(b?.value).entries) {
          const parsed = Date.parse(e.at);
          const at = Number.isNaN(parsed) ? Infinity : parsed;
          if (at >= (latest.get(e.player)?.at ?? -Infinity)) latest.set(e.player, { at, name: e.name });
        }
      }
      const ids = [...latest].filter(([, l]) => l.at < since).map(([id]) => id);
      for (let i = 0; i < ids.length; i += BATCH) {
        if (elapsed() > BUDGET_MS) {
          done.left += ids.length - i;
          return;
        }
        const batch = ids.slice(i, i + BATCH);
        // Most old entries still have a record: one read each, and the records of sentences only for the rest (AM.69).
        const records = await Promise.all(batch.map((id) => kv.get(`player/${id}`)));
        const orphans = batch.filter((_, j) => records[j] === null);
        const held = await Promise.all(orphans.map((id) => Promise.all(MODES.map((m) => kv.get(seenKey(id, m))))));
        const candidates = orphans
          .map((id, j) => ({ id, hits: held[j] }))
          .filter(({ hits }) => hits.every((s) => s === null || (seenAt(s.value) ?? Infinity) < since));
        // Read again just before they go: a record since, or a record of sentences written since, keeps the id (AM.68).
        const again = await Promise.all(candidates.map(({ id }) => Promise.all([kv.get(`player/${id}`), ...MODES.map((m) => kv.get(seenKey(id, m)))])));
        const leaving = candidates
          .filter(({ hits }, i) => again[i][0] === null && hits.every((s, j) => (s?.etag ?? null) === (again[i][j + 1]?.etag ?? null)))
          .map(({ id, hits }) => ({ id, name: latest.get(id)?.name ?? null, seen: MODES.map((m) => seenKey(id, m)).filter((_, j) => hits[j] !== null) }));
        await forgetMany(kv, leaving);
        done.players += leaving.length;
      }
    } catch {
      done.failed += 1;
    }
  }

  /**
   * Players not seen since `since`: decided for the whole batch, read again
   * just before they go (a game in between keeps its player), then removed
   * together (records.ts, forgetMany: one write per all-time board, AM.50).
   * A record with no readable time is given the run's.
   */
  async function removePlayers(batch: readonly { key: string; hit: Versioned }[], since: number): Promise<void> {
    const candidates: { key: string; id: string; etag: string; name: string | null }[] = [];
    const undated: string[] = [];
    for (const { key, hit } of batch) {
      const p = asPlayer(hit.value);
      if (!p) continue;
      const played = lastPlayed(p);
      if (played === null) undated.push(key);
      else if (played < since) candidates.push({ key, id: key.slice('player/'.length), etag: hit.etag, name: p.name });
    }
    // Different keys, so all at once: the first runs after the release date many (AM.59).
    await Promise.all(
      undated.map((key) =>
        update(kv, key, (cur) => {
          const q = asPlayer(cur);
          return q && lastPlayed(q) === null ? { ...(cur as object), playedAt: now.toISOString() } : undefined;
        }),
      ),
    );
    if (!candidates.length) return;
    const seenKeys = (id: string) => MODES.map((m) => seenKey(id, m));
    const read = () => Promise.all(candidates.map((c) => Promise.all([kv.get(c.key), ...seenKeys(c.id).map((k) => kv.get(k))])));
    const first = await read();
    const leaving = candidates.filter((_, i) => first[i].slice(1).every((s) => s === null || (seenAt(s.value) ?? Infinity) < since));
    if (!leaving.length) return;
    // Read again just before they go: a start or a score since keeps the player. The store has no
    // conditional delete, so a few round trips are left between this read and the deletes (forgetMany:
    // the board read and write, the name read and delete, then the record deletes).
    const again = await read();
    const unchanged = leaving.filter((c) => {
      const i = candidates.indexOf(c);
      return again[i].every((hit, j) => (hit?.etag ?? null) === (j === 0 ? c.etag : (first[i][j]?.etag ?? null)));
    });
    await forgetMany(
      kv,
      unchanged.map((c) => ({ id: c.id, name: c.name, seen: seenKeys(c.id).filter((_, j) => first[candidates.indexOf(c)][j + 1] !== null) })),
    );
    done.players += unchanged.length;
  }

  /** Records of sentences shown not written since `since`, each read again just before it goes; one with no time is given the run's. */
  async function removeRecords(batch: readonly { key: string; hit: Versioned }[], since: number): Promise<void> {
    const old: { key: string; etag: string }[] = [];
    const undated: string[] = [];
    for (const { key, hit } of batch) {
      const at = seenAt(hit.value);
      if (at === null) undated.push(key);
      else if (at < since) old.push({ key, etag: hit.etag });
    }
    await Promise.all(undated.map((key) => update(kv, key, (cur) => (cur === null || seenAt(cur) !== null ? undefined : { ...(cur as object), at: now.toISOString() }))));
    const again = await Promise.all(old.map((o) => kv.get(o.key)));
    const gone = old.filter((o, i) => again[i]?.etag === o.etag);
    await Promise.all(gone.map((o) => kv.delete(o.key)));
    done.seen += gone.length;
  }

  /**
   * Reads every key under `prefix` in batches, from a random place on, and
   * hands each batch to `act`. A batch that fails is counted as left for the
   * next run, and the run goes on (AM.50).
   */
  async function visit(prefix: string, act: (batch: { key: string; hit: Versioned }[]) => Promise<void>): Promise<void> {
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
      try {
        const hits = await Promise.all(batch.map((k) => kv.get(k)));
        await act(batch.flatMap((key, j) => (hits[j] ? [{ key, hit: hits[j]! }] : [])));
      } catch {
        done.left += batch.length;
        done.failed += batch.length;
      }
    }
  }
}
