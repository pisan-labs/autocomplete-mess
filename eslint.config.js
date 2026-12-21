import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'e2e/**/*.ts', 'netlify/**/*.ts', 'netlify/**/*.mts', 'scripts/**/*.mts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Byte-for-byte copies of HintWise platform files, pinned by sha256 in
    // test/platform-copies.test.ts: never lint-fix them.
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      '.netlify/**',
      'src/lib/hw-theme.js',
      'public/hw-events.js',
    ],
  },
);
