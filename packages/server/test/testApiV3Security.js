// Tests of the authentication (security scheme "session") and the read-only mode of the API v3, in process with a
// test controller using the decorators @Authenticated() and @Writes()

import express from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { Get, Post, Principal, Returns, Route } from 'covenix';
import { describe, it, afterEach, expect } from 'vitest';
import { createApi, mountApi } from '../build/lib/api/index.js';
import { Authenticated, Writes } from '../build/lib/api/security.js';
import { jwtSign } from '../build/lib/express/sessionTokens.js';
import { startApp } from './helpers/app.js';

const SECRET = 'test-secret';

class TestController {
  read(principal) {
    return { authenticated: principal.authenticated };
  }
  write() {
    return { written: true };
  }
}
// decorators applied as functions, the tests are JavaScript
Get('read')(TestController.prototype, 'read');
Principal()(TestController.prototype, 'read', 0);
Returns(200, z.object({ authenticated: z.boolean() }))(TestController.prototype, 'read');
Post('write')(TestController.prototype, 'write');
Returns(200, z.object({ written: z.boolean() }))(TestController.prototype, 'write');
Writes()(TestController.prototype, 'write', Object.getOwnPropertyDescriptor(TestController.prototype, 'write'));
Route('test')(TestController);
Authenticated()(TestController);

describe('API v3 security', function () {
  let server;

  /** starts an app with the test controller, returns its base url */
  async function start({ auth = {}, readOnly = false } = {}) {
    const api = createApi('1.0.0', '', { disabled: false, headerName: 'Authorization', jwtSecret: SECRET, ...auth });
    api.group('/api/v3', (v3) => v3.register(new TestController()));
    const app = express();
    app.locals.redisReadOnly = readOnly;
    app.use(express.json());
    mountApi(app, api, '');
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  }

  afterEach(function () {
    server?.close();
    server = undefined;
  });

  /** expects a 401 Problem Details response */
  async function expectUnauthorized(res, detail) {
    expect(res.status).to.equal(401);
    expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
    expect(res.headers.get('www-authenticate')).to.equal('Bearer realm="Redis Commander"');
    const body = await res.json();
    expect(body).to.include({ type: 'about:blank', title: 'Unauthorized', status: 401 });
    if (detail) expect(body.detail).to.match(detail);
  }

  describe('with http auth', function () {
    it('accepts a valid session token', async function () {
      const url = await start();
      const token = await jwtSign(SECRET, {});
      for (const header of [`Bearer ${token}`, `bearer ${token}`, `  Bearer   ${token} `]) {
        const res = await fetch(`${url}/api/v3/test/read`, { headers: { authorization: header } });
        expect(res.status, header).to.equal(200);
        expect(await res.json()).to.deep.equal({ authenticated: true });
      }
    });

    it('rejects requests without a token', async function () {
      const url = await start();
      await expectUnauthorized(await fetch(`${url}/api/v3/test/read`), /Missing session token/);
      for (const header of ['Bearer', 'Basic YTpi', 'token-without-scheme', 'Bearer a b']) {
        await expectUnauthorized(
          await fetch(`${url}/api/v3/test/read`, { headers: { authorization: header } }),
          /Missing session token: send "Authorization: Bearer <token>"/,
        );
      }
    });

    it('rejects invalid, expired, foreign and single use tokens', async function () {
      const url = await start();
      const tokens = {
        invalid: 'not.a.jwt',
        'other secret': await jwtSign('other-secret', {}),
        expired: jwt.sign({}, SECRET, {
          issuer: 'Redis Commander',
          subject: 'Session Token',
          algorithm: 'HS256',
          expiresIn: -10,
        }),
        'other subject': jwt.sign({}, SECRET, { issuer: 'Redis Commander', subject: 'SSO', algorithm: 'HS256' }),
        'single use': await jwtSign(SECRET, { singleUse: true }),
      };
      for (const [name, token] of Object.entries(tokens)) {
        const res = await fetch(`${url}/api/v3/test/read`, { headers: { authorization: `Bearer ${token}` } });
        expect(res.status, name).to.equal(401);
        await expectUnauthorized(res, /Session token invalid or expired/);
      }
    });

    it('reads the token from the configured header (server.httpAuthHeaderName)', async function () {
      const url = await start({ auth: { headerName: 'X-Redis-Commander-Auth' } });
      const token = await jwtSign(SECRET, {});
      let res = await fetch(`${url}/api/v3/test/read`, { headers: { 'x-redis-commander-auth': `Bearer ${token}` } });
      expect(res.status).to.equal(200);
      // the Authorization header belongs to the proxy (e.g. Istio) then
      res = await fetch(`${url}/api/v3/test/read`, { headers: { authorization: `Bearer ${token}` } });
      await expectUnauthorized(res, /send "X-Redis-Commander-Auth: Bearer <token>"/);
    });
  });

  it('without http auth all requests pass', async function () {
    const url = await start({ auth: { disabled: true } });
    const res = await fetch(`${url}/api/v3/test/read`);
    expect(res.status).to.equal(200);
    expect(await res.json()).to.deep.equal({ authenticated: false });
    expect((await fetch(`${url}/api/v3/test/write`, { method: 'POST' })).status).to.equal(200);
  });

  describe('read-only mode', function () {
    it('rejects operations changing data with 403, reading is allowed', async function () {
      const url = await start({ auth: { disabled: true }, readOnly: true });
      const res = await fetch(`${url}/api/v3/test/write`, { method: 'POST' });
      expect(res.status).to.equal(403);
      expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
      expect(await res.json()).to.deep.equal({
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        detail: 'Redis Commander is in read-only mode, data cannot be changed',
      });
      expect((await fetch(`${url}/api/v3/test/read`)).status).to.equal(200);
    });

    it('checks the authentication first', async function () {
      const url = await start({ readOnly: true });
      await expectUnauthorized(await fetch(`${url}/api/v3/test/write`, { method: 'POST' }));
    });

    it('allows operations changing data without read-only mode', async function () {
      const url = await start();
      const token = await jwtSign(SECRET, {});
      const res = await fetch(`${url}/api/v3/test/write`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.status).to.equal(200);
    });
  });

  describe('OpenAPI document', function () {
    it('describes the session scheme as bearer JWT and the 401 and 403 responses', async function () {
      const url = await start();
      const doc = await (await fetch(`${url}/api/v3/openapi.json`)).json();
      expect(doc.components.securitySchemes.session).to.include({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      });
      expect(doc.components.securitySchemes.session.description).to.include('Bearer <token>');
      const read = doc.paths['/api/v3/test/read'].get;
      const write = doc.paths['/api/v3/test/write'].post;
      expect(read.security).to.deep.equal([{ session: [] }]);
      expect(Object.keys(read.responses)).to.include('401');
      expect(Object.keys(read.responses)).to.not.include('403');
      expect(Object.keys(write.responses)).to.include.members(['401', '403']);
      expect(write.responses['403'].description).to.equal('Redis Commander is in read-only mode');
      for (const response of [read.responses['401'], write.responses['403']]) {
        expect(Object.keys(response.content)).to.deep.equal(['application/problem+json']);
      }
    });

    it('describes the configured header as API key header', async function () {
      const url = await start({ auth: { headerName: 'X-Redis-Commander-Auth' } });
      const doc = await (await fetch(`${url}/api/v3/openapi.json`)).json();
      expect(doc.components.securitySchemes.session).to.include({
        type: 'apiKey',
        in: 'header',
        name: 'X-Redis-Commander-Auth',
      });
    });
  });

  describe('in the app', function () {
    it('uses the http auth settings of the config', async function () {
      const app = await startApp({
        args: ['--http-auth-username', 'admin', '--http-auth-password', 'secret'],
        env: { NAUGHTY_ISTIO_WORKAROUND_HEADER: 'X-Rc-Auth' },
      });
      try {
        const doc = await (await app.fetch('/api/v3/openapi.json')).json();
        expect(doc.components?.securitySchemes?.session).to.include({ type: 'apiKey', name: 'X-Rc-Auth' });
      } finally {
        await app.stop();
      }
    });
  });
});
