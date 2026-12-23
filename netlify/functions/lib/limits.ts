/**
 * How much one browser, and one internet address, may ask of the game in an
 * hour (review of main, AM.2). The counts are kept per hour:
 *
 * - new games: STARTS_PER_HOUR per player (a browser's code, or an account),
 *   and STARTS_PER_ADDRESS_HOUR per address, so a class or an office behind
 *   one address is not stopped by its neighbours, and a script that makes new
 *   codes still meets a wall;
 * - names on the board: as many per address as games, since each needs a
 *   finished game (review, AM.27);
 * - the player's own data and Forget me: OTHER_PER_ADDRESS_HOUR per address;
 * - the platform's forget call at an account deletion (a session and
 *   `confirm: "DELETE"`): FORGETS_PER_ACCOUNT_HOUR per account, counted once
 *   the session is checked; the address is counted only for a session that is
 *   refused or cannot be checked (AM.74). The count is kept under the
 *   account's hash, also for people who never played here and for a deletion
 *   that then fails, and goes with the hour's other counts; the privacy text
 *   says so (AM.78, AM.81).
 *
 * An address's count is spread over SHARDS keys, each with its share of the
 * limit, and a request adds to one chosen at random (the next, when it is
 * full), so requests sent together rarely write the same key (AM.26).
 *
 * An IPv6 visitor holds a whole /64, so that is what is counted. The address
 * is never stored: only the first 16 hex digits of a sha256 of it mixed with
 * a random value made for that hour (`salt/<hour>`). The cleanup deletes the
 * counters and the value of every hour gone by (cleanup.ts), so once an hour
 * is over, its keys cannot be turned back into addresses (AM.8).
 *
 * A counter that many requests write at once may still stay busy; then the
 * request goes through (and the kind is logged) rather than failing: a limit
 * is not worth an error for a person.
 */
import { StoreBusy, update, type KV } from './store';

export const STARTS_PER_HOUR = 120;
export const STARTS_PER_ADDRESS_HOUR = 2_000;
export const SCORES_PER_ADDRESS_HOUR = STARTS_PER_ADDRESS_HOUR;
export const OTHER_PER_ADDRESS_HOUR = 600;
/** The platform's forget calls for one account in an hour; a forget can be repeated, so a few retries are plenty. */
export const FORGETS_PER_ACCOUNT_HOUR = 30;
export const SHARDS = 8;
/** Tries on a busy counter before the request is let through. */
const TRIES = 10;

export type Kind = 'start' | 'score' | 'other';
const PER_ADDRESS: Readonly<Record<Kind, number>> = { start: STARTS_PER_ADDRESS_HOUR, score: SCORES_PER_ADDRESS_HOUR, other: OTHER_PER_ADDRESS_HOUR };

/** The hour a moment falls in, UTC: "2026122114". */
export function hourOf(d: Date): string {
  return d.toISOString().slice(0, 13).replace(/[-T]/g, '');
}

/** The part of an address one visitor holds: an IPv4 address whole, an IPv6 address's first 64 bits. */
export function addressPart(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip.trim());
  if (v4) return v4[1];
  const bare = ip.trim().toLowerCase().replace(/%.*$/, '');
  if (!bare.includes(':')) return bare;
  const [head, tail = ''] = bare.split('::');
  const left = head ? head.split(':') : [];
  const right = bare.includes('::') && tail ? tail.split(':') : [];
  const groups = bare.includes('::') ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

function count(x: unknown): number {
  return x && typeof x === 'object' && typeof (x as { n?: unknown }).n === 'number' ? (x as { n: number }).n : 0;
}

function saltOf(x: unknown): string | null {
  return x && typeof x === 'object' && typeof (x as { salt?: unknown }).salt === 'string' ? (x as { salt: string }).salt : null;
}

/** This hour's random value, made by the first request of the hour: read first, made only when absent. */
async function hourSalt(kv: KV, hour: string, randomId: () => string): Promise<string> {
  const key = `salt/${hour}`;
  const stored = saltOf((await kv.get(key))?.value);
  if (stored) return stored;
  const fresh = randomId();
  if (await kv.create(key, { v: 1, salt: fresh })) return fresh;
  return saltOf((await kv.get(key))?.value) ?? fresh;
}

export interface LimitDeps {
  kv: KV;
  now: () => Date;
  rng: () => number;
  randomId: () => string;
  sha256Hex: (text: string) => Promise<string>;
  log?: (message: string) => void;
}

type Counted = 'counted' | 'full' | 'busy';

/** Adds one to the counter unless it is at `max`. */
async function add(key: string, max: number, deps: LimitDeps): Promise<Counted> {
  try {
    return (await update(deps.kv, key, (cur) => (count(cur) >= max ? undefined : { n: count(cur) + 1 }), TRIES)).written ? 'counted' : 'full';
  } catch (err) {
    if (!(err instanceof StoreBusy)) throw err;
    return 'busy';
  }
}

function letThrough(kind: string, deps: LimitDeps): true {
  // The kind only: the key holds the scrambled address, and a log outlives the hour.
  deps.log?.(`limit: a ${kind} counter stayed busy; let through`);
  return true;
}

/** Counts a request from this address; false when the address has had its share this hour. */
export async function addressWithin(kind: Kind, ip: string | undefined, deps: LimitDeps): Promise<boolean> {
  if (!ip) return true;
  const hour = hourOf(deps.now());
  const salt = await hourSalt(deps.kv, hour, deps.randomId);
  const who = (await deps.sha256Hex(`${salt}:${addressPart(ip)}`)).slice(0, 16);
  const share = Math.ceil(PER_ADDRESS[kind] / SHARDS);
  const first = Math.min(SHARDS - 1, Math.floor(deps.rng() * SHARDS));
  for (let i = 0; i < SHARDS; i++) {
    const result = await add(`rate/${hour}/${kind}-address/${who}/${(first + i) % SHARDS}`, share, deps);
    if (result === 'counted') return true;
    if (result === 'busy') return letThrough(kind, deps);
  }
  return false;
}

/** Counts the platform's forget call for this account (a hash already); false when it has had its share this hour. */
export async function accountWithin(account: string, deps: LimitDeps): Promise<boolean> {
  const result = await add(`rate/${hourOf(deps.now())}/forget-account/${account.slice(0, 16)}`, FORGETS_PER_ACCOUNT_HOUR, deps);
  return result === 'busy' ? letThrough('account', deps) : result === 'counted';
}

/** Counts a new game for this player (a hash already); false when they have had their share this hour. */
export async function playerWithin(player: string, deps: LimitDeps): Promise<boolean> {
  const result = await add(`rate/${hourOf(deps.now())}/start-player/${player.slice(0, 16)}`, STARTS_PER_HOUR, deps);
  return result === 'busy' ? letThrough('player', deps) : result === 'counted';
}
