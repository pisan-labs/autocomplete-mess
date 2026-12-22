/** The browser's side of the game API (netlify/functions/lib/handler.ts). */
import type { BoardResponse, ForgetResult, GuessResponse, MeResult, MineResult, Mode, Period, ScoreResult, StartResponse } from '../shared/api';

/** Who is asking: the device token always; the HintWise session when signed in. */
export interface Identity {
  token: string;
  session: string | null;
}

export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const OFFLINE = "Couldn't reach the game. Check your connection and try again.";

export interface Api {
  /** `who` lets the server skip sentences this player was shown in earlier games. */
  start(mode: Mode, who?: Identity): Promise<StartResponse>;
  guess(runId: string, guess: string): Promise<GuessResponse>;
  choose(runId: string, choice: number): Promise<GuessResponse>;
  giveUp(runId: string): Promise<GuessResponse>;
  score(runId: string, name: string, who: Identity): Promise<ScoreResult>;
  me(who: Identity): Promise<MeResult>;
  /** Everything stored for the player, read only (Download my data). */
  mine(who: Identity): Promise<MineResult>;
  /**
   * `runId`: the game on screen, which ends with it. `board`: the board shown, sent back as it now stands.
   * `deleting`: for Delete my account, the server first checks the sign-in is recent enough (answers 403 `reauth` if not).
   */
  forget(who: Identity, runId?: string | null, board?: { mode: Mode; period: Period }, deleting?: boolean): Promise<ForgetResult>;
  /** `fresh` skips any cached copy: after the player's own change, they must see it. */
  board(mode: Mode, period: Period, fresh?: boolean): Promise<BoardResponse>;
}

export function httpApi(send: typeof fetch = (...a) => fetch(...a)): Api {
  async function call<T>(path: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await send(path, init);
    } catch {
      throw new ApiError(0, 'offline', OFFLINE);
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // Not JSON: Netlify's own error page, or a cut connection.
    }
    if (!res.ok) {
      const b = (body ?? {}) as { error?: unknown; message?: unknown };
      const message = typeof b.message === 'string' ? b.message : 'Something went wrong. Please try again.';
      throw new ApiError(res.status, typeof b.error === 'string' ? b.error : 'http', message);
    }
    if (body === null) throw new ApiError(res.status, 'bad-reply', 'The game sent a reply it could not read. Please try again.');
    return body as T;
  }

  function post<T>(path: string, body: Record<string, unknown>, who?: Identity): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who?.session) headers.authorization = `Bearer ${who.session}`;
    return call<T>(path, { method: 'POST', headers, body: JSON.stringify(who ? { ...body, token: who.token } : body) });
  }

  return {
    start: (mode, who) => post('/api/runs', { mode }, who),
    guess: (runId, guess) => post('/api/runs/guess', { runId, guess }),
    choose: (runId, choice) => post('/api/runs/guess', { runId, choice }),
    giveUp: (runId) => post('/api/runs/give-up', { runId }),
    score: (runId, name, who) => post('/api/scores', { runId, name }, who),
    me: (who) => post('/api/me', {}, who),
    mine: (who) => post('/api/mine', {}, who),
    forget: (who, runId, board, deleting) => post('/api/forget', { ...(runId ? { runId } : {}), ...(board ?? {}), ...(deleting ? { deleting: true } : {}) }, who),
    board: (mode, period, fresh = false) =>
      call(`/api/board?mode=${encodeURIComponent(mode)}&period=${period}`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        ...(fresh ? { cache: 'no-store' as const } : {}),
      }),
  };
}
