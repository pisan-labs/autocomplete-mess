/**
 * Optional HintWise sign-in (owner, 21 December 2026: "a user chooses
 * nickname even when logged in"). main.ts loads this module only while
 * src/shared/config.ts switches sign-in on, so the game never downloads the
 * sign-in code otherwise.
 *
 * It mounts the platform's sign-in controls (src/lib/auth.ts, copied from
 * the HintWise template) at the right of the header, and tells the game when
 * someone signs in or out. "Delete my account" first removes the game's own
 * data (its names and streaks live in Netlify Blobs, which the platform's
 * deletion does not reach), then lets the platform delete the account; if
 * the game's data cannot be removed, the account is not deleted, and when the
 * sign-in is too old for the platform to delete the account, the game's data
 * is left as it is too.
 */
import type { AuthCallback, mountSignIn as MountSignIn } from './lib/auth';

export interface SignInHooks {
  /** True once per sign-in (not on token refreshes), false on sign-out. */
  onChange(signedIn: boolean): void;
  /** Removes this player's names and streaks, with their session. */
  forgetGameData(session: string): Promise<void>;
}

export interface SignInDeps {
  mountSignIn: typeof MountSignIn;
  onAuth: (cb: AuthCallback) => () => void;
  currentToken: () => Promise<string | null>;
  hasSupabase: () => boolean;
  fetch?: typeof fetch;
}

export interface SignIn {
  /** The session token while signed in, else null. */
  session(): Promise<string | null>;
}

export const GAME_DATA_NOT_REMOVED =
  'Your names and streaks in this game could not be removed just now, so your account was not deleted. Please try again.';

/**
 * When this session's sign-in happened, in ms: the newest amr[].timestamp
 * in the token, read as the platform's delete-account reads it
 * (claude-built-apps platform/src/account/delete-service.ts), or null.
 * Only a hint for the page: the platform checks the token itself.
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

/**
 * The platform deletes an account only for a sign-in from the last 15
 * minutes, by its own clock. The game goes ahead only well inside that (a
 * minute's margin for the two clocks); for an older sign-in, or one whose
 * time it cannot read, it asks the player to sign in again itself and sends
 * nothing on, so neither the game's data nor the account goes without the
 * other (review of main, AM.15, point 1; sign-in review, AM.38).
 */
export const GAME_DATA_WINDOW_MS = 14 * 60 * 1000;

/** The platform's own words for an old sign-in (delete-service.ts REAUTH), so the panel shows them as it always does. */
export const SIGN_IN_AGAIN_FIRST = 'For your safety, sign in again, then delete your account within 15 minutes.';

/** The fetch "Delete my account" uses: the game's data first, then the platform. */
export function deletingFetch(hooks: Pick<SignInHooks, 'forgetGameData'>, send: typeof fetch = (...a) => fetch(...a), now: () => number = Date.now): typeof fetch {
  return async (input, init) => {
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const session = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
    const at = session ? signedInAt(session) : null;
    // Too old, or no readable time: refuse here, as the platform would, and ask the platform nothing.
    if (session && (at === null || now() - at > GAME_DATA_WINDOW_MS)) {
      return new Response(JSON.stringify({ status: 'reauth', message: SIGN_IN_AGAIN_FIRST }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }
    try {
      if (!session) throw new Error('no session');
      await hooks.forgetGameData(session);
    } catch {
      return new Response(JSON.stringify({ status: 'error', message: GAME_DATA_NOT_REMOVED }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    }
    return send(input, init);
  };
}

export function startSignIn(el: HTMLElement, hooks: SignInHooks, deps: SignInDeps): SignIn | null {
  if (!deps.hasSupabase()) return null;
  deps.mountSignIn(el, { deleteOptions: { fetch: deletingFetch(hooks, deps.fetch) } });
  let last: string | null | undefined;
  deps.onAuth((user) => {
    const id = user?.id ?? null;
    if (id === last) return;
    const first = last === undefined;
    last = id;
    // A page that opens signed out has nothing to undo.
    if (first && id === null) return;
    hooks.onChange(id !== null);
  });
  return { session: () => deps.currentToken() };
}
