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
 * the game's data cannot be removed, the account is not deleted.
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

/** The fetch "Delete my account" uses: the game's data first, then the platform. */
export function deletingFetch(hooks: Pick<SignInHooks, 'forgetGameData'>, send: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return async (input, init) => {
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const session = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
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
