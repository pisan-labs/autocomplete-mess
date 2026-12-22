/**
 * The session getter the page uses while sign-in is on. It waits for the
 * sign-in code to load, so nothing a signed-in player does in the first
 * moments after the page opens is done as the device instead (review of
 * main, AM.16). A sign-in module that fails to load counts as signed out.
 */
export interface SessionSource {
  session(): Promise<string | null>;
}

/** `ready` gives the sign-in code's promise as it stands when the session is asked for. */
export function sessionFrom(ready: () => Promise<SessionSource | null>): () => Promise<string | null> {
  return async () => {
    const source = await ready().catch(() => null);
    return source ? source.session() : null;
  };
}
