import { defineConfig } from '@playwright/test';

// The walkthrough runs against the production build (`vite preview`), so the
// CSP meta tag is enforced. /api is the real handler on a store in memory
// (local-api.ts): nothing reaches Netlify. e2e/signin.spec.ts builds and
// serves its own copy, with sign-in drawn, on port 4174.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  use: { baseURL: 'http://localhost:4173' },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
