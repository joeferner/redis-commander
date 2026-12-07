import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const tsFiles = ['**/*.ts', '**/*.tsx'];

export default [
  {
    ignores: [
      'node_modules/',
      '**/coverage/',
      'tmp/',
      'test-results/',
      'playwright-report/',
      // TypeScript build output
      'packages/shared/dist/',
      'packages/server/build/',
      'packages/client/dist/',
      // vendored third-party code and the generated browser bundle
      'packages/server/web/static/bootstrap/',
      'packages/server/web/static/scripts/jquery-*.js',
      'packages/server/web/static/scripts/jquery.*.js',
      'packages/server/web/static/scripts/vendor.js',
    ],
  },
  js.configs.recommended,
  {
    // server, CLI and tooling: ES modules on Node.js
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    // pm2 loads its config file with require()
    files: ['**/*.cjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    // esbuild entry for the browser bundle
    files: ['packages/server/web/client/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // classic browser scripts loaded by packages/server/web/views/layout.ejs, sharing globals with each other
    files: ['packages/server/web/static/scripts/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...globals.jquery,
        require: 'readonly', // provided by vendor.js
        ejs: 'readonly',
        ClipboardJS: 'readonly',
        dateFormat: 'readonly',
        redisReadOnly: 'readonly', // inline script in web/views/home/home.ejs
        signinPath: 'readonly', // inline script in web/views/home/home.ejs
      },
    },
  },
  {
    files: ['packages/server/web/static/scripts/redisCommander.js'],
    languageOptions: { globals: { BinaryView: 'readonly' } }, // web/static/scripts/binaryView.js
  },
  {
    // Code-quality findings in the legacy browser scripts are warnings until the React rewrite
    // (Phase 5) replaces them. Everywhere else (server, tests, tooling) these rules are errors.
    files: ['packages/server/web/static/scripts/*.js'],
    rules: {
      'no-unused-vars': 'warn',
      'no-useless-assignment': 'warn',
      'no-useless-escape': 'warn',
      'no-prototype-builtins': 'warn',
      'no-case-declarations': 'warn',
      'preserve-caught-error': 'warn',
    },
  },
  // TypeScript: recommended rules including the ones that need type information, each file checked with
  // the tsconfig.json it belongs to (project service)
  ...tseslint.configs.recommendedTypeChecked.map((config) => ({ ...config, files: tsFiles })),
  {
    files: tsFiles,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    // the React web client runs in the browser
    files: ['packages/client/src/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      // data access only through the generated client and its TanStack Query bindings (src/api/*.gen.ts)
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use the generated API client hooks (src/api/api.hooks.gen.ts).' },
        { name: 'XMLHttpRequest', message: 'Use the generated API client hooks (src/api/api.hooks.gen.ts).' },
      ],
    },
  },
  { ...reactHooks.configs.flat.recommended, files: ['packages/client/src/**/*.{ts,tsx}'] },
  prettier,
];
