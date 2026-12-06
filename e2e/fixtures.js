'use strict';

// Fixtures for the e2e tests:
// - app: redis-commander started once per worker (packages/server/test/helpers/app.js), options per file via
//   test.use({ appArgs: [...], appEnv: {...} })
// - redis: client for the test database, flushed before each test (packages/server/test/helpers/redis.js)
// - page: opened at the app, fails the test on uncaught JavaScript errors in the page

const base = require('@playwright/test');
const { startApp } = require('../packages/server/test/helpers/app');
const { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } = require('../packages/server/test/helpers/redis');

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;

const test = base.test.extend({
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
    page.on('pageerror', (err) => errors.push(err.message));
    await use(page);
    base.expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});

/** tree node (jstree anchor) of a key or folder by its label, e.g. "set (2)" or "user:* (3)" */
function treeNode(page, label) {
  return page.getByRole('treeitem', { name: label, exact: true });
}

/** open the app and wait for the keys of the connection to be loaded */
async function openApp(page) {
  await page.goto('./');
  await base.expect(treeNode(page, `local (${connectionId.slice(2)})`)).toBeVisible();
  await base.expect(page.locator('#keyTree .jstree-loading')).toHaveCount(0);
}

module.exports = { test, expect: base.expect, treeNode, openApp, connectionId };
