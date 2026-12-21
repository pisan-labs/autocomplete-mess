import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { CSP } from './csp';
import { handle, type Deps } from './netlify/functions/lib/handler';
import { randomId, sha256Hex } from './netlify/functions/lib/ids';
import { PUZZLES } from './netlify/functions/lib/puzzles';
import { MemoryKV } from './netlify/functions/lib/store';

/** Adds the CSP meta tag to the built page only: the dev server injects inline styles. */
function cspMeta(): Plugin {
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    },
  };
}

/**
 * /api/* under `vite` and `vite preview`: the same handler as the Netlify
 * function (netlify/functions/api.mts), on a store in memory that lasts as
 * long as the server. Never part of the build: production serves /api from
 * the function.
 */
export function localApi(deps: Partial<Deps> = {}): Connect.NextHandleFunction {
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
        puzzles: PUZZLES,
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

function apiRoutes(): Plugin {
  return {
    name: 'local-api',
    configureServer: (server) => void server.middlewares.use(localApi()),
    configurePreviewServer: (server) => void server.middlewares.use(localApi()),
  };
}

export default defineConfig({
  base: '/',
  plugins: [apiRoutes(), cspMeta()],
  build: {
    outDir: 'dist',
    sourcemap: true,
    target: 'es2022',
  },
});
