/**
 * Who a signed-in player is. Sign-in is optional (owner, 21 December 2026:
 * "a user chooses nickname even when logged in"): signed in, a player's
 * nickname and best streaks follow their HintWise account to any device;
 * signed out, they follow the device. The board shows only the nickname.
 *
 * The check is GET <auth>/auth/v1/user with the person's session token and
 * the platform's public anon key: Supabase Auth answers the user only for a
 * valid, unexpired session. No secret is needed, and the browser's word is
 * never taken for who someone is.
 */

/** Public by design: the platform's Auth address and anon key (claude-built-apps platform/supabase.json). */
export const AUTH_URL = 'https://auth.hintwise.org';
export const PUBLIC_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFya3R4bHJseWNlZmZ5b3pkd2hxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY4ODEwMTAsImV4cCI6MjA5MjQ1NzAxMH0.Vuku-irT3kAHZYibK23q6dpyOEqV_Eg5zB78I3dyshE';
export const AUTH_TIMEOUT_MS = 2_500;

const BEARER = /^Bearer ([A-Za-z0-9._~+/=-]{10,8192})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type UserCheck =
  | { kind: 'user'; id: string }
  /** A token Supabase does not accept: expired, forged, or signed out. */
  | { kind: 'signed-out' }
  /** Auth could not answer: never treated as a yes. */
  | { kind: 'unavailable'; why: string };

export type VerifyUser = (token: string) => Promise<UserCheck>;

const SESSION_SHAPE = /^[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}$/;

/**
 * A Supabase session token is a JWT: three base64url parts joined by dots.
 * Anything else is refused before the auth service is asked, so nobody can
 * make the function call out with any ten characters (review, AM.16).
 */
export function sessionShaped(token: string): boolean {
  return token.length <= 8192 && SESSION_SHAPE.test(token);
}

/** The session token in an Authorization header, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  if (typeof header !== 'string') return null;
  const m = BEARER.exec(header.trim());
  return m ? m[1] : null;
}

export interface SupabaseUserOptions {
  anonKey?: string;
  url?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function supabaseUser(o: SupabaseUserOptions = {}): VerifyUser {
  const send = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = (o.url ?? AUTH_URL).replace(/\/+$/, '');
  const anonKey = o.anonKey ?? PUBLIC_ANON_KEY;
  const limit = o.timeoutMs ?? AUTH_TIMEOUT_MS;
  return async (token) => {
    let res: Response;
    try {
      res = await send(`${base}/auth/v1/user`, {
        headers: { apikey: anonKey, authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(limit),
      });
    } catch (err) {
      return { kind: 'unavailable', why: err instanceof Error ? err.name : 'fetch failed' };
    }
    if (res.status === 401 || res.status === 403) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'unavailable', why: `auth answered ${res.status}` };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { kind: 'unavailable', why: 'auth answered something that is not JSON' };
    }
    const id = body && typeof body === 'object' ? (body as { id?: unknown }).id : undefined;
    return typeof id === 'string' && UUID.test(id) ? { kind: 'user', id } : { kind: 'unavailable', why: 'auth answered no user id' };
  };
}
