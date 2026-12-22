/**
 * How the page is put together (main.ts calls this with the real parts):
 * the game, and HintWise sign-in beside it while it is switched on. Kept
 * apart from main.ts so the unit tests can check the wiring itself: that
 * every request waits for the sign-in code and goes with its session, and
 * that the sign-in panel's events reach the game (sign-in review, AM.43).
 */
import { mountApp, type AppHandle, type Track } from './app';
import type { Api } from './lib/api';
import type { AuthCallback, mountSignIn as MountSignIn } from './lib/auth';
import type { LocalState } from './lib/local';
import { sessionFrom } from './lib/session';
import type { SignIn, startSignIn as StartSignIn } from './signin';

/** The sign-in code, loaded only while sign-in is on (main.ts imports it on demand). */
export interface SignInModules {
  startSignIn: typeof StartSignIn;
  mountSignIn: typeof MountSignIn;
  onAuth: (cb: AuthCallback) => () => void;
  currentToken: () => Promise<string | null>;
  hasSupabase: () => boolean;
}

export interface BootParts {
  doc: Document;
  api: Api;
  local: LocalState;
  track?: Track;
  signInEnabled: boolean;
  loadSignIn: () => Promise<SignInModules>;
}

export interface Booted {
  app: AppHandle;
  /** The sign-in, once its code has loaded: null while off, without Supabase values, or when the code failed to load. */
  signIn(): Promise<SignIn | null>;
}

export function boot(parts: BootParts): Booted {
  let signInReady: Promise<SignIn | null> = Promise.resolve(null);
  let offered = false;
  const app = mountApp(parts.doc, {
    api: parts.api,
    local: parts.local,
    track: parts.track,
    // Waits for the sign-in code while it loads (lib/session.ts, AM.16).
    session: sessionFrom(() => signInReady),
    signInOffered: () => offered,
  });
  if (parts.signInEnabled) {
    signInReady = parts.loadSignIn().then((m) => {
      const el = parts.doc.getElementById('signin');
      if (!el) return null;
      const signIn = m.startSignIn(
        el,
        {
          onChange: (signedIn, atOpen) => void app.signedInChanged(signedIn, atOpen),
          forgetGameData: (session) => app.forgetForDeletion(session),
        },
        { mountSignIn: m.mountSignIn, onAuth: m.onAuth, currentToken: m.currentToken, hasSupabase: m.hasSupabase },
      );
      offered = signIn !== null;
      return signIn;
    });
  }
  return { app, signIn: () => signInReady };
}
