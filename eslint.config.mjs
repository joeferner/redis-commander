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
  // TypeScript: recommended rules including the ones that need type information, each file checked with
  // the tsconfig.json it belongs to (project service)
  ...tseslint.configs.strictTypeChecked.map((config) => ({ ...config, files: tsFiles })),
  {
    files: tsFiles,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // event handlers like `() => setOpen(false)`: the shorthand is clearer than a block
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      // numbers print as expected in strings (sizes, counts, ports)
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/restrict-plus-operands': ['error', { allowNumberAndString: true }],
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
