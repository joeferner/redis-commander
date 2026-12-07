// The legacy JSON routes replaced by the API v3 are deprecated: Deprecation (RFC 9745) and Link headers. The API v3,
// the pages of the UI and the SSO redirect are not.

import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { closeTestRedis, flushTestDb, redisTestConfig } from './helpers/redis.js';

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;
// 2026-12-07
const DEPRECATION = '@1796601600';

/** expects the deprecation headers, the Link points to the API docs below the url prefix */
function expectDeprecated(res, urlPrefix = '') {
  expect(res.headers.get('deprecation'), res.url).to.equal(DEPRECATION);
  expect(res.headers.get('link'), res.url).to.equal(`<${urlPrefix}/api/docs>; rel="deprecation"; type="text/html"`);
}

describe('deprecation of the legacy routes', function () {
  let app;

  beforeAll(async function () {
    await flushTestDb();
    app = await startApp();
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  it('marks /apiv1, /apiv2 and the JSON routes of the old UI as deprecated', async function () {
    const post = (path, body) =>
      app.fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const responses = [
      await app.fetch('/apiv1/redisCommands'),
      await app.fetch('/apiv2/server/info'),
      // also errors
      await app.fetch('/apiv2/keys/R%3Aunknown%3A1%3A0/a'),
      await app.fetch('/connections'),
      await app.fetch('/config'),
      await post('/login/detectDb', { serverType: 'redis', hostname: 'localhost' }),
      await app.fetch(`/tools/export?${new URLSearchParams({ connection: connectionId, keyPrefix: 'nothing:' })}`),
      await post('/signin', { username: 'a', password: 'b' }),
    ];
    for (const res of responses) {
      await res.arrayBuffer();
      expectDeprecated(res);
    }
  });

  it('does not mark the API v3, the UI and its forms', async function () {
    for (const path of ['/api/v3/auth/status', '/api/v3/openapi.json', '/', '/tools/forms/export']) {
      const res = await app.fetch(path);
      await res.arrayBuffer();
      expect(res.headers.get('deprecation'), path).to.equal(null);
    }
  });

  it('links the API docs below the url prefix', async function () {
    const prefixed = await startApp({ urlPrefix: '/rc' });
    try {
      const res = await prefixed.fetch('/rc/apiv2/server/info');
      await res.arrayBuffer();
      expectDeprecated(res, '/rc');
    } finally {
      await prefixed.stop();
    }
  });
});
