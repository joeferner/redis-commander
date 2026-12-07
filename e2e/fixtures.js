// Fixtures for the e2e tests:
// - app: redis-commander started once per worker (packages/server/test/helpers/app.js), options per file via
//   test.use({ appArgs: [...], appEnv: {...} })
// - redis: client for the test database, flushed before each test (packages/server/test/helpers/redis.js)
// - page: fails the test on uncaught JavaScript errors in the page and on anything the Content-Security-Policy of
//   the app blocks (lib/express/security.ts)
//
// The tests use the React client at /ui/ (packages/client), by roles and accessible names as a user sees them.

import { test as baseTest, expect } from '@playwright/test';
import { startApp } from '../packages/server/test/helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from '../packages/server/test/helpers/redis.js';

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;

const test = baseTest.extend({
  appArgs: [[], { scope: 'worker', option: true }],
  appEnv: [{}, { scope: 'worker', option: true }],

  app: [
    async ({ appArgs, appEnv }, use) => {
      const app = await startApp({ args: appArgs, env: appEnv });
      await use(app);
      await app.stop();
      await closeTestRedis();
    },
    { scope: 'worker' },
  ],

  // depends on app: the worker fixture closes the Redis client after the last test
  // eslint-disable-next-line no-unused-vars
  redis: async ({ app }, use) => {
    await flushTestDb();
    await use(await getTestRedis());
  },

  baseURL: async ({ app }, use) => {
    await use(app.baseUrl);
  },

  page: async ({ page }, use) => {
    const errors = [];
    const cspViolations = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' && msg.text().includes('Content Security Policy')) cspViolations.push(msg.text());
    });
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
    expect(cspViolations, 'requests, scripts or styles blocked by the Content-Security-Policy').toEqual([]);
  },
});

/** the node of the key tree of a key or folder by its name, e.g. "set" or "user" (the folder of "user:1") */
function treeNode(page, name) {
  return page.getByRole('treeitem', { name, exact: true });
}

/** the key tree of the connection */
function keyTree(page) {
  return page.getByRole('tree', { name: /^Keys of / });
}

/** open the client and wait for the keys of the connection to be loaded */
async function openApp(page) {
  await page.goto('./ui/');
  // attached, not visible: the tree of an empty database has no height
  await expect(keyTree(page)).toBeAttached();
  await expect(page.getByRole('combobox', { name: 'Connection' })).toHaveValue(/^local/);
}

/** the details of the selected key, or the server info */
function details(page) {
  return page.getByRole('main');
}

export { test, expect, treeNode, keyTree, openApp, details, connectionId };
