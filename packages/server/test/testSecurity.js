// Integration tests: security headers of the responses and the protection against cross-site requests (CSRF)

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis } from './helpers/redis.js';

describe('security', function () {
  let app;
  let redis;
  let connId;

  /** run a command with the web CLI, with extra request headers */
  function exec(targetApp, cmd, headers = {}) {
    return targetApp.fetch(`/apiv2/exec/${connId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams({ cmd }).toString(),
    });
  }

  beforeAll(async function () {
    redis = await getTestRedis();
    app = await startApp();
    const body = await (await app.fetch('/connections')).json();
    connId = encodeURIComponent(body.connections[0].conId);
  });

  beforeEach(async function () {
    await flushTestDb();
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  describe('security headers', function () {
    it('are set on the page, static files and api responses', async function () {
      for (const urlPath of ['/', '/scripts/redisCommander.js', '/connections', '/apiv2/server/info']) {
        const res = await app.fetch(urlPath);
        expect(res.status, urlPath).to.equal(200);
        const csp = res.headers.get('content-security-policy');
        expect(csp, urlPath).to.include("default-src 'self'");
        expect(csp).to.include("object-src 'none'");
        expect(csp).to.include("base-uri 'self'");
        expect(csp).to.include("frame-ancestors 'self'");
        expect(csp).to.include('frame-src https://redis.io');
        expect(csp).to.include("worker-src 'self' blob:");
        expect(res.headers.get('x-content-type-options')).to.equal('nosniff');
        expect(res.headers.get('referrer-policy')).to.equal('same-origin');
        expect(res.headers.get('cross-origin-opener-policy')).to.equal('same-origin');
        expect(res.headers.get('cross-origin-resource-policy')).to.equal('same-origin');
        expect(res.headers.get('x-powered-by')).to.equal(null);
      }
    });

    it('are set on errors', async function () {
      const res = await app.fetch('/does/not/exist');
      expect(res.status).to.equal(404);
      expect(res.headers.get('x-content-type-options')).to.equal('nosniff');
      // the error page of Express sets an even stricter policy
      expect(res.headers.get('content-security-policy')).to.match(/default-src '(self|none)'/);
    });

    it('frame-ancestors can be configured', async function () {
      const other = await startApp({ env: { FRAME_ANCESTORS: "'self' https://dashboard.example.com" } });
      try {
        const csp = (await other.fetch('/')).headers.get('content-security-policy');
        expect(csp).to.include("frame-ancestors 'self' https://dashboard.example.com");
      } finally {
        await other.stop();
      }
    });
  });

  describe('cross-origin requests changing data', function () {
    it('are rejected for pages of other sites (Sec-Fetch-Site)', async function () {
      for (const site of ['cross-site', 'same-site']) {
        const res = await exec(app, 'set csrf 1', { 'sec-fetch-site': site, origin: 'https://evil.example.com' });
        expect(res.status, site).to.equal(403);
        expect(await res.text()).to.equal('Forbidden - cross-origin request');
      }
      expect(await redis.exists('csrf')).to.equal(0);
    });

    it('are rejected for other origins without Sec-Fetch-Site (older browsers)', async function () {
      for (const origin of ['https://evil.example.com', `http://localhost:${app.port}`, 'null']) {
        const res = await exec(app, 'set csrf 1', { origin });
        expect(res.status, origin).to.equal(403);
      }
      expect(await redis.exists('csrf')).to.equal(0);
    });

    it('are rejected for all routes changing data, also sign-in and login', async function () {
      const headers = { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' };
      const requests = [
        ['POST', `/apiv2/key/${connId}/k`, { stringValue: 'x' }],
        ['DELETE', '/apiv2/list/value', { connectionId: connId, key: 'l', index: 0 }],
        ['PATCH', `/apiv2/key/${connId}/k`, { key: 'k2' }],
        ['POST', '/login', { hostname: '127.0.0.1', port: 6379 }],
        ['POST', `/logout/${connId}`, {}],
        ['POST', '/signin', { username: 'a', password: 'b' }],
        ['POST', '/tools/import', { connection: connId, data: 'SET k v' }],
      ];
      for (const [method, urlPath, body] of requests) {
        const res = await app.fetch(urlPath, { method, headers, body: JSON.stringify(body) });
        expect(res.status, `${method} ${urlPath}`).to.equal(403);
      }
      expect(await redis.exists('k')).to.equal(0);
    });

    it('are allowed from the own origin', async function () {
      let res = await exec(app, 'set csrf 1', { 'sec-fetch-site': 'same-origin', origin: app.baseUrl });
      expect(res.status).to.equal(200);
      res = await exec(app, 'set csrf 2', { origin: app.baseUrl });
      expect(res.status).to.equal(200);
      expect(await redis.get('csrf')).to.equal('2');
    });

    it('are allowed without browser headers (scripts, curl) and typed into the address bar', async function () {
      expect((await exec(app, 'set csrf 1')).status).to.equal(200);
      expect((await exec(app, 'set csrf 2', { 'sec-fetch-site': 'none' })).status).to.equal(200);
      expect(await redis.get('csrf')).to.equal('2');
    });

    it('reading data from other sites is still allowed (links, no CORS: the page cannot read the answer)', async function () {
      const res = await app.fetch('/apiv2/server/info', { headers: { 'sec-fetch-site': 'cross-site' } });
      expect(res.status).to.equal(200);
      expect(res.headers.get('access-control-allow-origin')).to.equal(null);
    });
  });
});
