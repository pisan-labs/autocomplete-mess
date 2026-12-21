/**
 * What this device remembers (localStorage, under "acm:" keys): the random
 * device token that identifies a player who has not signed in, their
 * leaderboard name, their best streak in each mode, and the last mode.
 * A blocked store falls back to memory for the open page.
 */
import { base64url } from '../shared/b64';
import { isMode, type Mode } from '../shared/api';

export interface LocalState {
  /** The device token, made on first use: 32 random bytes, base64url (43 characters). */
  token(): string;
  name(): string | null;
  setName(name: string): void;
  clearName(): void;
  best(mode: Mode): number;
  setBest(mode: Mode, streak: number): void;
  lastMode(): Mode | null;
  setLastMode(mode: Mode): void;
  /** Clears the name and streaks, and makes a new token: a new player on the board. */
  forget(): void;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function safe(storage: Store | null): Store {
  const memory = new Map<string, string>();
  return {
    getItem: (k) => {
      try {
        if (storage) return storage.getItem(k);
      } catch {
        // Blocked (private mode, a policy): memory instead.
      }
      return memory.get(k) ?? null;
    },
    setItem: (k, v) => {
      memory.set(k, v);
      try {
        storage?.setItem(k, v);
      } catch {
        // Memory keeps it for the open page.
      }
    },
    removeItem: (k) => {
      memory.delete(k);
      try {
        storage?.removeItem(k);
      } catch {
        // Nothing more to do.
      }
    },
  };
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function localState(storage: Store | null, random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): LocalState {
  const s = safe(storage);
  const key = (k: string) => `acm:${k}`;
  return {
    token() {
      const t = s.getItem(key('token'));
      if (t && TOKEN.test(t)) return t;
      const fresh = base64url(random(32));
      s.setItem(key('token'), fresh);
      return fresh;
    },
    name: () => s.getItem(key('name')),
    setName: (name) => s.setItem(key('name'), name),
    clearName: () => s.removeItem(key('name')),
    best(mode) {
      const n = Number(s.getItem(key(`best:${mode}`)));
      return Number.isInteger(n) && n > 0 ? n : 0;
    },
    setBest: (mode, streak) => s.setItem(key(`best:${mode}`), String(streak)),
    lastMode() {
      const m = s.getItem(key('mode'));
      return isMode(m) ? m : null;
    },
    setLastMode: (mode) => s.setItem(key('mode'), mode),
    forget() {
      for (const k of ['token', 'name', 'mode', 'best:sayings-type', 'best:sayings-pick', 'best:texts-type', 'best:texts-pick']) s.removeItem(key(k));
    },
  };
}
