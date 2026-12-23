import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect } from 'vite';
import { handle, type Deps } from './netlify/functions/lib/handler';
import { randomId, sha256Hex } from './netlify/functions/lib/ids';
import { MemoryKV } from './netlify/functions/lib/store';

/**
 * /api/* under `vite` and `vite preview` (vite.config.ts) and the sign-in
 * Playwright file (e2e/signin.spec.ts): the same handler as the Netlify
 * function (netlify/functions/api.mts), on a store in memory that lasts as
 * long as the server. Never part of the build: production serves /api from
 * the function. The sentences come in `deps`, so this file imports no data.
 */
export function localApi(deps: Partial<Deps> & Pick<Deps, 'puzzles'>): Connect.NextHandleFunction {
  const kv = new MemoryKV();
  return (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction) => {
    if (!req.url?.startsWith('/api/')) return next();
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const request = new Request(`http://localhost${req.url}`, { method: req.method, headers, body });
      void handle(request, {
        kv,
        now: () => new Date(),
        rng: Math.random,
        randomId: () => randomId(),
        sha256Hex,
        ...deps,
      }).then(async (response) => {
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    });
  };
}
