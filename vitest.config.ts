import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // jsdom gives localStorage only to a page with a real origin.
    environmentOptions: { jsdom: { url: 'http://localhost/' } },
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text'],
      include: ['src/**/*.ts', 'netlify/functions/lib/**/*.ts'],
      // src/main.ts only boots the page; the .mts files only wire the Netlify
      // runtime to lib/. They are exercised by the Playwright walkthrough.
      exclude: ['src/main.ts', 'src/**/*.d.ts'],
      thresholds: { statements: 85, branches: 85, functions: 85, lines: 85 },
    },
  },
});
