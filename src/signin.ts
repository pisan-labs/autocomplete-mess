/**
 * Optional HintWise sign-in (owner, 21 December 2026: "a user chooses
 * nickname even when logged in"). main.ts loads this module only while
 * src/shared/config.ts switches sign-in on, so the game never downloads the
 * sign-in code otherwise.
 *
 * It mounts the platform's sign-in controls (src/lib/auth.ts, copied from
 * the HintWise template) at the right of the header, and tells the game when
 * someone signs in or out. "Delete my account" first removes the game's own
 * data, then lets the platform delete the account; if the game's data cannot
 * be removed, the account is not deleted. The platform asks this game too,
 * but the page goes first so the browser's own records go with the account
 * (AM.75). The game's
 * function removes it only for a sign-in recent enough for the platform,
 * judged on its own clock (src/shared/session-age.ts); for an older one the
 * player is asked to sign in again and nothing is removed or deleted
 * (sign-in review, AM.38 and AM.44).
 */
import type { AuthCallback, mountSignIn as MountSignIn } from './lib/auth';
import { SIGN_IN_AGAIN_FIRST } from './shared/session-age';

export interface SignInHooks {
  /** Once per sign-in (not on token refreshes) and at each sign-out; `atOpen` for the state the page opened in. */
  onChange(signedIn: boolean, atOpen: boolean): void;
  /**
   * Removes this player's names and streaks, with their session: 'reauth'
   * when the game's server finds the sign-in too old, and removed nothing.
   * Throws when it could not be done.
   */
  forgetGameData(session: string): Promise<'removed' | 'reauth'>;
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

/** The platform asked for a new sign-in after the game's data went: say what happened (its clock and the game's are over a minute apart). */
export const GAME_DATA_GONE_SIGN_IN_AGAIN =
  'Your names and streaks in this game are removed, but your account is not deleted yet. For your safety, sign in again, then delete your account within 15 minutes.';

/** The account service could not be reached after the game's data went. */
export const GAME_DATA_GONE_NO_SERVICE =
  'Your names and streaks in this game are removed, but the account service could not be reached, so your account is not deleted yet. Check your connection and try again.';

function answer(status: number, body: { status: string; message: string }): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** The fetch "Delete my account" uses: the game's data first, then the platform. */
export function deletingFetch(hooks: Pick<SignInHooks, 'forgetGameData'>, send: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return async (input, init) => {
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const session = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
    let done: 'removed' | 'reauth';
    try {
      if (!session) throw new Error('no session');
      done = await hooks.forgetGameData(session);
    } catch {
      return answer(503, { status: 'error', message: GAME_DATA_NOT_REMOVED });
    }
    // Too old by the game's clock: refused there, as the platform would, and the platform is asked nothing.
    if (done === 'reauth') return answer(403, { status: 'reauth', message: SIGN_IN_AGAIN_FIRST });
    let res: Response;
    try {
      res = await send(input, init);
    } catch {
      return answer(503, { status: 'error', message: GAME_DATA_GONE_NO_SERVICE });
    }
    if (res.status === 403) {
      const body = (await res.clone().json().catch(() => null)) as { status?: unknown } | null;
      if (body?.status === 'reauth') return answer(403, { status: 'reauth', message: GAME_DATA_GONE_SIGN_IN_AGAIN });
    }
    return res;
  };
}

export function startSignIn(el: HTMLElement, hooks: SignInHooks, deps: SignInDeps): SignIn | null {
  if (!deps.hasSupabase()) return null;
  deps.mountSignIn(el, { deleteOptions: { fetch: deletingFetch(hooks, deps.fetch) } });
  let last: string | null | undefined;
  deps.onAuth((user) => {
    const id = user?.id ?? null;
    if (id === last) return;
    const atOpen = last === undefined;
    last = id;
    hooks.onChange(id !== null, atOpen);
  });
  return { session: () => deps.currentToken() };
}
