import { defineConfig, type Plugin } from 'vite';
import { CSP } from './csp';
import { localApi } from './local-api';
import { PUZZLES } from './netlify/functions/lib/puzzles';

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

/** /api/* under `vite` and `vite preview` (local-api.ts), with the game's sentences. */
function apiRoutes(): Plugin {
  return {
    name: 'local-api',
    configureServer: (server) => void server.middlewares.use(localApi({ puzzles: PUZZLES })),
    configurePreviewServer: (server) => void server.middlewares.use(localApi({ puzzles: PUZZLES })),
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
