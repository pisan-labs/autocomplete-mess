/**
 * How much one browser, and one internet address, may ask of the game in an
 * hour (review of main, AM.2). The counts are kept per hour:
 *
 * - new games: STARTS_PER_HOUR per player (a browser's code, or an account),
 *   and STARTS_PER_ADDRESS_HOUR per address, so a class or an office behind
 *   one address is not stopped by its neighbours, and a script that makes new
 *   codes still meets a wall;
 * - the other requests that write (a name on the board, the player's own
 *   data, Forget me): OTHER_PER_ADDRESS_HOUR per address.
 *
 * An IPv6 visitor holds a whole /64, so that is what is counted. The address
 * is never stored: only the first 16 hex digits of a sha256 of it mixed with
 * a random value made for that hour (`salt/<hour>`). The cleanup deletes the
 * counters and the value of every hour gone by (cleanup.ts), so once an hour
 * is over, its keys cannot be turned back into addresses (AM.8).
 *
 * A counter that many requests write at once may stay busy; then the request
 * goes through (and is logged) rather than failing: a limit is not worth an
 * error for a person.
 */
import { StoreBusy, update, type KV } from './store';

export const STARTS_PER_HOUR = 120;
export const STARTS_PER_ADDRESS_HOUR = 2_000;
export const OTHER_PER_ADDRESS_HOUR = 600;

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

/** This hour's random value, made by the first request of the hour. */
async function hourSalt(kv: KV, hour: string, randomId: () => string): Promise<string> {
  const key = `salt/${hour}`;
  const fresh = randomId();
  if (await kv.create(key, { v: 1, salt: fresh })) return fresh;
  const hit = await kv.get(key);
  const salt = hit && typeof (hit.value as { salt?: unknown }).salt === 'string' ? (hit.value as { salt: string }).salt : null;
  return salt ?? fresh;
}

export interface LimitDeps {
  kv: KV;
  now: () => Date;
  randomId: () => string;
  sha256Hex: (text: string) => Promise<string>;
  log?: (message: string) => void;
}

/** Adds one to the counter; false when it was already at `max`. A counter too busy to write lets the request through. */
async function within(key: string, max: number, deps: LimitDeps): Promise<boolean> {
  try {
    return (await update(deps.kv, key, (cur) => (count(cur) >= max ? undefined : { n: count(cur) + 1 }))).written;
  } catch (err) {
    if (!(err instanceof StoreBusy)) throw err;
    deps.log?.(`limit: ${key} busy, let through`);
    return true;
  }
}

/** Counts a request from this address; false when the address has had its share this hour. */
export async function addressWithin(kind: 'start' | 'other', ip: string | undefined, deps: LimitDeps): Promise<boolean> {
  if (!ip) return true;
  const hour = hourOf(deps.now());
  const salt = await hourSalt(deps.kv, hour, deps.randomId);
  const who = (await deps.sha256Hex(`${salt}:${addressPart(ip)}`)).slice(0, 16);
  return within(`rate/${hour}/${kind}-address/${who}`, kind === 'start' ? STARTS_PER_ADDRESS_HOUR : OTHER_PER_ADDRESS_HOUR, deps);
}

/** Counts a new game for this player (a hash already); false when they have had their share this hour. */
export async function playerWithin(player: string, deps: LimitDeps): Promise<boolean> {
  return within(`rate/${hourOf(deps.now())}/start-player/${player.slice(0, 16)}`, STARTS_PER_HOUR, deps);
}
