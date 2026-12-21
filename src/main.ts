// The theme switch first, so <hw-theme-toggle> is defined before anything draws.
import './lib/hw-theme.js';
import './styles.css';
import { mountApp } from './app';
import { httpApi } from './lib/api';
import { localState } from './lib/local';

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

mountApp(document, {
  api: httpApi(),
  local: localState(storage()),
  track: (name, props) => window.hintwise?.track?.(name, props),
});
