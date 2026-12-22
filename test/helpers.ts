import type { VerifyUser } from '../netlify/functions/lib/auth';
import type { Puzzle } from '../netlify/functions/lib/game';
import { handle, type Deps } from '../netlify/functions/lib/handler';
import { sha256Hex } from '../netlify/functions/lib/ids';
import { MemoryKV } from '../netlify/functions/lib/store';

export const TOKEN_A = 'A'.repeat(43);
export const TOKEN_B = 'B'.repeat(43);
export const USER_ID = 'a1b2c3d4-e5f6-4789-a012-b3c4d5e6f789';

/** Pick it's three wrong choices: the answer with its first and last words changed, as the real ones change two words. */
function decoys(answer: string): string[] {
  const w = answer.split(' ');
  const swap = (first: boolean, last: boolean) => [first ? 'Zz' : w[0], ...w.slice(1, -1), last ? 'zz' : w[w.length - 1]].join(' ');
  return [swap(true, false), swap(false, true), swap(true, true)];
}
const S = (id: string, style: 'type' | 'pick', level: 1 | 2 | 3, answer: string, mess: string): Puzzle => ({
  id, deck: 'sayings', style, level, answer, mess, ...(style === 'pick' ? { decoys: decoys(answer) } : {}),
});
const T = (id: string, style: 'type' | 'pick', level: 1 | 2 | 3, answer: string, mess: string): Puzzle => ({
  id, deck: 'texts', style, level, answer, mess, ...(style === 'pick' ? { decoys: decoys(answer) } : {}),
});

/** Small pools, one per game, so tests can solve every sentence. */
export const TEST_PUZZLES: Puzzle[] = [
  S('s1', 'type', 1, 'A bird in the hand is worth two in the bush', 'A bard on the band if worry tow in the brush'),
  S('s2', 'type', 2, 'Actions speak louder than words', 'Auctions speak lauder then wards'),
  S('s3', 'type', 3, 'Better late than never', 'Butter late then fever'),
  S('s4', 'pick', 1, 'Every cloud has a silver lining', 'Ever clown his a sliver lining'),
  S('s5', 'pick', 2, 'Too many cooks spoil the broth', 'Toy mangy crooks spool tie booth'),
  T('t1', 'type', 1, 'Running late, save me a seat', 'Rubbing lame, sage me a sear'),
  T('t2', 'pick', 1, 'Can you pick up milk on the way home', 'Cab yon pick up mild on thee way hone'),
];

export function answerOf(mess: string): string {
  const p = TEST_PUZZLES.find((x) => x.mess === mess);
  if (!p) throw new Error(`no puzzle for ${mess}`);
  return p.answer;
}

/** The harness's clock when a test sets none. */
export const HARNESS_NOW = new Date('2026-12-21T12:00:00Z');

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const payloadOf = (token: string): { sub?: unknown } | null => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown };
  } catch {
    return null;
  }
};

/** A session for USER_ID shaped as the auth service makes one, signed in `minutesAgo` before `now` (amr, as delete-account reads it). */
export function sessionSignedIn(minutesAgo: number, now: Date = HARNESS_NOW): string {
  const timestamp = Math.floor((now.getTime() - minutesAgo * 60_000) / 1000);
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: USER_ID, amr: [{ method: 'otp', timestamp }] })}.signature`;
}

/** Signed-in users for tests: the session "good.session.token", or one from sessionSignedIn, is USER_ID. */
export const fakeVerify: VerifyUser = async (token) => {
  if (token === 'good.session.token' || payloadOf(token)?.sub === USER_ID) return { kind: 'user', id: USER_ID };
  if (token === 'down.session.token') return { kind: 'unavailable', why: 'test' };
  return { kind: 'signed-out' };
};

export interface Harness {
  kv: MemoryKV;
  deps: Deps;
  clock: { now: Date };
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }>;
}

export function harness(over: Partial<Deps> = {}): Harness {
  const kv = new MemoryKV();
  const clock = { now: new Date(HARNESS_NOW) };
  let n = 0;
  const deps: Deps = {
    kv,
    puzzles: TEST_PUZZLES,
    now: () => clock.now,
    rng: () => 0,
    randomId: () => `id${String(++n).padStart(20, '0')}`,
    sha256Hex,
    verifyUser: fakeVerify,
    log: () => {},
    ...over,
  };
  return {
    kv,
    deps,
    clock,
    async call(method, path, body, headers = {}) {
      const init: RequestInit = { method, headers: { 'content-type': 'application/json', ...headers } };
      if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
      const res = await handle(new Request(`http://localhost${path}`, init), deps);
      return { status: res.status, body: (await res.json()) as Record<string, unknown>, headers: res.headers };
    },
  };
}

/** A run played by `token`'s player to its end with `solved` right answers, then a miss. */
export async function finishedRun(h: Harness, solved: number, mode = 'sayings-type', token = TOKEN_A): Promise<string> {
  const start = await h.call('POST', '/api/runs', { mode, token });
  const runId = start.body.runId as string;
  let puzzle = start.body.puzzle as { mess: string };
  for (let i = 0; i < solved; i++) {
    const r = await h.call('POST', '/api/runs/guess', { runId, guess: answerOf(puzzle.mess) });
    puzzle = r.body.next as { mess: string };
  }
  await h.call('POST', '/api/runs/give-up', { runId });
  return runId;
}

export { handle };
