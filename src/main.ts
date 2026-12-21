// The theme switch first, so <hw-theme-toggle> is defined before anything draws.
import './lib/hw-theme.js';
import './styles.css';
import { mountApp } from './app';
import { httpApi } from './lib/api';
import { localState } from './lib/local';
import { SIGN_IN_ENABLED } from './shared/config';
import type { SignIn } from './signin';

// hw-events.js adds track() beside the theme API (hw-theme.d.ts says to merge here).
declare global {
  interface HintwiseGlobal {
    track?: (name: string, props?: Record<string, string | number>) => void;
  }
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const api = httpApi();
const local = localState(storage());
let signIn: SignIn | null = null;

const app = mountApp(document, {
  api,
  local,
  track: (name, props) => window.hintwise?.track?.(name, props),
  session: async () => (signIn ? signIn.session() : null),
});

// Optional HintWise sign-in: its code is fetched only when it is switched on.
if (SIGN_IN_ENABLED) {
  void Promise.all([import('./signin'), import('./lib/auth'), import('./lib/supabase')]).then(([s, auth, supa]) => {
    const el = document.getElementById('signin');
    if (!el) return;
    signIn = s.startSignIn(
      el,
      {
        onChange: (signedIn) => void app.signedInChanged(signedIn),
        forgetGameData: async (session) => void (await api.forget({ token: local.token(), session })),
      },
      { mountSignIn: auth.mountSignIn, onAuth: (cb) => auth.onAuth(cb), currentToken: () => auth.currentToken(), hasSupabase: supa.hasSupabase },
    );
  });
}
