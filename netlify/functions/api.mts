/** Wires the Netlify runtime (Blobs, client IP) to the pure handler in lib/handler.ts. */
import { getStore } from '@netlify/blobs';
import type { Config, Context } from '@netlify/functions';
import { SIGN_IN_ENABLED } from '../../src/shared/config';
import { supabaseUser } from './lib/auth';
import { handle } from './lib/handler';
import { randomId, sha256Hex } from './lib/ids';
import { PUZZLES } from './lib/puzzles';
import { BlobsKV } from './lib/store';

// Optional HintWise sign-in (src/shared/config.ts). Public values only; no secret.
const verifyUser = SIGN_IN_ENABLED ? supabaseUser() : undefined;

export default async (req: Request, context: Context): Promise<Response> => {
  const kv = new BlobsKV(getStore({ name: 'autocomplete-mess', consistency: 'strong' }));
  return handle(req, {
    kv,
    puzzles: PUZZLES,
    now: () => new Date(),
    rng: Math.random,
    randomId: () => randomId(),
    sha256Hex,
    verifyUser,
    clientIp: context.ip,
  });
};

export const config: Config = {
  path: ['/api/runs', '/api/runs/guess', '/api/runs/give-up', '/api/scores', '/api/me', '/api/mine', '/api/forget', '/api/board'],
};
