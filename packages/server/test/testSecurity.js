// Integration tests: security headers of the responses, the protection against cross-site requests (CSRF) and
// against DNS rebinding (allowed host names)

import http from 'node:http';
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
    it('are set on the page, api responses and the healthcheck', async function () {
      // the page: the web client, or a 404 with a hint when it is not built (the server tests do not build it)
      for (const urlPath of ['/', '/healthcheck', '/connections', '/apiv2/server/info', '/api/v3/config']) {
        const res = await app.fetch(urlPath);
        if (urlPath !== '/') expect(res.status, urlPath).to.equal(200);
        const csp = res.headers.get('content-security-policy');
        expect(csp, urlPath).to.include("default-src 'self'");
        // the web client has no inline scripts and needs no eval
        expect(csp).to.include("script-src 'self';");
        expect(csp).to.not.include('unsafe-eval');
        expect(csp).to.include("object-src 'none'");
        expect(csp).to.include("base-uri 'self'");
        expect(csp).to.include("frame-ancestors 'self'");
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

  describe('allowed host names (DNS rebinding)', function () {
    /** GET request with the given Host header (fetch does not allow to set it) */
    function getWithHost(targetApp, host, urlPath = '/apiv2/server/info', headers = {}) {
      return new Promise((resolve, reject) => {
        const req = http.get(
          { host: '127.0.0.1', port: targetApp.port, path: urlPath, headers: { host, ...headers } },
          (res) => {
            let body = '';
            res.on('data', (chunk) => (body += chunk));
            res.on('end', () => resolve({ status: res.statusCode, body }));
          },
        );
        req.on('error', reject);
      });
    }

    it('all host names are allowed by default', async function () {
      expect((await getWithHost(app, 'evil.example.com')).status).to.equal(200);
    });

    describe('with server.allowedHosts', function () {
      let restricted;

      beforeAll(async function () {
        restricted = await startApp({ env: { ALLOWED_HOSTS: ' redis.example.com , .internal.example' } });
      });

      afterAll(async function () {
        if (restricted) await restricted.stop();
      });

      it('allows the listed host names, with port, any case and trailing dot', async function () {
        for (const host of [
          'redis.example.com',
          'redis.example.com:8081',
          'REDIS.Example.COM.',
          'redis.example.com:80',
        ]) {
          expect((await getWithHost(restricted, host)).status, host).to.equal(200);
        }
      });

      it('allows a domain and its subdomains for entries starting with a dot', async function () {
        for (const host of ['internal.example', 'rc.internal.example:8081', 'a.b.internal.example']) {
          expect((await getWithHost(restricted, host)).status, host).to.equal(200);
        }
      });

      it('always allows IP addresses and localhost', async function () {
        for (const host of [
          `127.0.0.1:${restricted.port}`,
          '[::1]:8081',
          '10.1.2.3',
          'localhost:8081',
          'rc.localhost',
        ]) {
          expect((await getWithHost(restricted, host)).status, host).to.equal(200);
        }
      });

      it('rejects other host names for all requests, also pages and static files', async function () {
        for (const host of [
          'evil.example.com',
          'xredis.example.com',
          'redis.example.com.evil.com',
          'evilinternal.example',
        ]) {
          for (const urlPath of ['/', '/healthcheck', '/apiv2/server/info']) {
            const res = await getWithHost(restricted, host, urlPath);
            expect(res.status, `${host} ${urlPath}`).to.equal(403);
            expect(res.body).to.equal('Forbidden - host not allowed');
          }
        }
        expect(restricted.log()).to.include('with host "evil.example.com" rejected, not in server.allowedHosts');
      });

      it('rejects invalid Host headers', async function () {
        for (const host of ['redis.example.com@evil.com', 'redis.example.com/x', 'a b']) {
          expect((await getWithHost(restricted, host)).status, host).to.equal(403);
        }
      });

      it('checks the Host header, not X-Forwarded-Host (a rebound page can set it)', async function () {
        const res = await getWithHost(restricted, 'evil.example.com', '/apiv2/server/info', {
          'x-forwarded-host': 'redis.example.com',
        });
        expect(res.status).to.equal(403);
      });
    });

    it('invalid entries are rejected at startup', async function () {
      for (const value of ['https://redis.example.com', 'redis.example.com:8081', 'redis.example.com/path']) {
        await expect(startApp({ env: { ALLOWED_HOSTS: value } }), value).rejects.toThrow(
          /Config key "server.allowedHosts" must be a list of host names without scheme and port/,
        );
      }
    });
  });
});
