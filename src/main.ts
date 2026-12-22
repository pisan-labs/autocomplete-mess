// The theme switch first, so <hw-theme-toggle> is defined before anything draws.
import './lib/hw-theme.js';
import './styles.css';
import { boot } from './boot';
import { httpApi } from './lib/api';
import { localState } from './lib/local';
import { SIGN_IN_ENABLED } from './shared/config';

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

// The wiring is boot.ts, where the unit tests check it; this file only hands it the real parts.
boot({
  doc: document,
  api: httpApi(),
  local: localState(storage()),
  track: (name, props) => window.hintwise?.track?.(name, props),
  signInEnabled: SIGN_IN_ENABLED,
  // Optional HintWise sign-in: its code is fetched only when it is switched on.
  loadSignIn: () =>
    Promise.all([import('./signin'), import('./lib/auth'), import('./lib/supabase')]).then(([s, auth, supa]) => ({
      startSignIn: s.startSignIn,
      mountSignIn: auth.mountSignIn,
      onAuth: (cb) => auth.onAuth(cb),
      currentToken: () => auth.currentToken(),
      hasSupabase: supa.hasSupabase,
    })),
});
