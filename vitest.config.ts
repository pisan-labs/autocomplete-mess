import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // jsdom gives localStorage only to a page with a real origin.
    environmentOptions: { jsdom: { url: 'http://localhost/' } },
    include: ['test/**/*.test.ts'],
    // No Supabase env in tests, whatever the shell or a local .env holds: the
    // sign-in modules' defaults would otherwise reach the real service.
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
    coverage: {
      provider: 'v8',
      reporter: ['text'],
      include: ['src/**/*.ts', 'netlify/functions/lib/**/*.ts'],
      // src/main.ts only hands src/boot.ts the real parts (boot.ts, the wiring,
      // is unit tested: test/boot.test.ts); the .mts files only wire the
      // Netlify runtime to lib/. Playwright runs both (e2e/).
      exclude: ['src/main.ts', 'src/**/*.d.ts'],
      thresholds: { statements: 85, branches: 85, functions: 85, lines: 85 },
    },
  },
});
