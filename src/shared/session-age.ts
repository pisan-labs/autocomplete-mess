/**
 * How old a HintWise sign-in is, for "Delete my account". The platform
 * deletes an account only for a sign-in from the last 15 minutes, by its own
 * clock (claude-built-apps platform/src/account/delete-service.ts). The game
 * removes its own data first, and only well inside that: 14 minutes, judged
 * by the game's function on its own clock, so the browser's clock plays no
 * part (sign-in review, AM.38 and AM.44). Read by the function (handler.ts,
 * POST /api/forget with `deleting`) and by its tests.
 */

/** The game removes its data for a deletion only for a sign-in this recent: a minute inside the platform's 15. */
export const GAME_DATA_WINDOW_MS = 14 * 60 * 1000;

/** The platform's own words for an old sign-in (delete-service.ts REAUTH), so the panel shows them as it always does. */
export const SIGN_IN_AGAIN_FIRST = 'For your safety, sign in again, then delete your account within 15 minutes.';

/**
 * When this session's sign-in happened, in ms: the newest amr[].timestamp in
 * the token, read as the platform's delete-account reads it, or null. The
 * function reads it only after the auth service has accepted the token, so
 * the time is the service's own.
 */
export function signedInAt(token: string): number | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { amr?: unknown };
    if (!Array.isArray(payload?.amr)) return null;
    const ts = payload.amr.map((a) => Number((a as { timestamp?: unknown } | null)?.timestamp)).filter((t) => Number.isFinite(t) && t > 0);
    return ts.length ? Math.max(...ts) * 1000 : null;
  } catch {
    return null;
  }
}

/** True when a sign-in at `at` (ms, or null when unreadable) is recent enough at `now` for the game to remove its data. */
export function recentEnough(at: number | null, now: number): boolean {
  return at !== null && now - at <= GAME_DATA_WINDOW_MS;
}
