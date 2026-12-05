import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  {
    ignores: [
      'node_modules/',
      'docs/coverage/',
      'tmp/',
      'test-results/',
      'playwright-report/',
      // vendored third-party code and the generated browser bundle
      'web/static/bootstrap/',
      'web/static/scripts/jquery-*.js',
      'web/static/scripts/jquery.*.js',
      'web/static/scripts/vendor.js',
    ],
  },
  js.configs.recommended,
  {
    // server, CLI and tooling: CommonJS on Node.js
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },
  {
    files: ['test/**/*.js'],
    languageOptions: { globals: { ...globals.mocha } },
  },
  {
    // esbuild entry for the browser bundle: CommonJS require() in the browser
    files: ['web/client/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.commonjs } },
  },
  {
    // classic browser scripts loaded by web/views/layout.ejs, sharing globals with each other
    files: ['web/static/scripts/*.js'],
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
    files: ['web/static/scripts/redisCommander.js'],
    languageOptions: { globals: { BinaryView: 'readonly' } }, // web/static/scripts/binaryView.js
  },
  {
    // Code-quality findings in existing code are warnings until the TypeScript conversion
    // (Phase 2) and the React rewrite (Phase 5) replace that code. New errors still fail CI.
    rules: {
      'no-unused-vars': 'warn',
      'no-useless-assignment': 'warn',
      'no-useless-escape': 'warn',
      'no-prototype-builtins': 'warn',
      'no-case-declarations': 'warn',
      'preserve-caught-error': 'warn',
    },
  },
  prettier,
];
