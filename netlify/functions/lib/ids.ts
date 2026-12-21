/** Random ids and hashes, from Web Crypto (Node 20+ and every browser). */
import { base64url } from '../../../src/shared/b64';

const B64URL = /^[A-Za-z0-9_-]+$/;

export function randomId(byteCount = 16): string {
  return base64url(crypto.getRandomValues(new Uint8Array(byteCount)));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A run id: its UTC day (so old runs can be cleared by day) and 128 random bits. */
export const RUN_ID = /^(\d{8})-([A-Za-z0-9_-]{22})$/;

export function newRunId(now: Date, random = randomId()): string {
  return `${now.toISOString().slice(0, 10).replace(/-/g, '')}-${random}`;
}

/** The store key of a run, or null for anything that is not a run id. */
export function runKey(runId: unknown): string | null {
  if (typeof runId !== 'string') return null;
  const m = RUN_ID.exec(runId);
  return m ? `run/${m[1]}/${m[2]}` : null;
}

/** The player's device token: 32 random bytes the browser makes and keeps. */
export function isToken(token: unknown): token is string {
  return typeof token === 'string' && token.length === 43 && B64URL.test(token);
}
