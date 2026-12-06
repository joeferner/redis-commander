import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/test*.js'],
    // the integration tests share one Redis test database: run the files one after the other
    fileParallelism: false,
    // the integration tests start the app as a separate process
    testTimeout: 30000,
    hookTimeout: 30000,
    // coverage is measured by c8 (npm run coverage), as it also covers the app processes started by the tests:
    // - worker threads: their coverage is written with the vitest process, the child processes of the
    //   default "forks" pool end without writing theirs
    // - native import of the test files and lib/ instead of the Vite module runner: c8 measures the files as
    //   they are (the transformed code shows lines as covered that are not); the tests use no vi.mock
    pool: 'threads',
    experimental: {
      viteModuleRunner: false,
      nodeLoader: false,
    },
  },
});
