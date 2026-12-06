// Fixtures for the e2e tests:
// - app: redis-commander started once per worker (packages/server/test/helpers/app.js), options per file via
//   test.use({ appArgs: [...], appEnv: {...} })
// - redis: client for the test database, flushed before each test (packages/server/test/helpers/redis.js)
// - page: opened at the app, fails the test on uncaught JavaScript errors in the page and on anything the
//   Content-Security-Policy of the app blocks (lib/express/security.ts)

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

/** tree node (jstree anchor) of a key or folder by its label, e.g. "set (2)" or "user:* (3)" */
function treeNode(page, label) {
  return page.getByRole('treeitem', { name: label, exact: true });
}

/** open the app and wait for the keys of the connection to be loaded */
async function openApp(page) {
  await page.goto('./');
  await expect(treeNode(page, `local (${connectionId.slice(2)})`)).toBeVisible();
  await expect(page.locator('#keyTree .jstree-loading')).toHaveCount(0);
}

export { test, expect, treeNode, openApp, connectionId };
