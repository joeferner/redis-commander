// API v3 integration tests of the AuthController: auth status, sign-in with username and password, SSO sign-in and
// the renewal of the session tokens, against the app started as a separate process

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { startApp } from './helpers/app.js';

const USER = 'admin';
const PASSWORD = 'secret pw';
const JWT_SECRET = 'jwt-secret-for-tests';
const SSO_SECRET = 'sso-shared-secret-for-tests';
const SSO_ISSUER = 'https://idp.example.com';

const AUTH_ARGS = ['--http-auth-username', USER, '--http-auth-password', PASSWORD];
const SSO_ENV = {
  SSO_ENABLED: 'true',
  SSO_JWT_SECRET: SSO_SECRET,
  SSO_ISSUER,
  NODE_CONFIG: JSON.stringify({ server: { httpAuth: { jwtSecret: JWT_SECRET } } }),
};

/** a token of the identity provider */
function ssoToken(options = {}, secret = SSO_SECRET) {
  return jwt.sign({ email: 'user@example.com' }, secret, {
    issuer: SSO_ISSUER,
    subject: 'user-1',
    expiresIn: 60,
    algorithm: 'HS256',
    jwtid: crypto.randomUUID(),
    ...options,
  });
}

/** POST with a JSON body and an optional bearer token */
function post(app, path, body, token) {
  return app.fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** GET with an optional bearer token */
function get(app, path, token) {
  return app.fetch(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
}

/** expects session tokens: two different JWTs of the app, the query token is single use */
async function expectTokens(res) {
  expect(res.status).to.equal(200);
  const body = await res.json();
  expect(Object.keys(body).sort()).to.deep.equal(['bearerToken', 'queryToken']);
  expect(body.bearerToken).to.not.equal(body.queryToken);
  return body;
}

/** expects a Problem Details response, returns its body */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  const body = await res.json();
  expect(body.status).to.equal(status);
  return body;
}

describe('API v3 auth', function () {
  describe('with http auth and SSO', function () {
    let app;

    beforeAll(async function () {
      app = await startApp({ args: AUTH_ARGS, env: SSO_ENV });
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    async function signIn() {
      return expectTokens(await post(app, '/api/v3/auth/signin', { username: USER, password: PASSWORD }));
    }

    describe('GET /api/v3/auth/status', function () {
      it('is public and tells whether the request is signed in', async function () {
        const res = await get(app, '/api/v3/auth/status');
        expect(res.status).to.equal(200);
        expect(await res.json()).to.deep.equal({
          signInRequired: true,
          ssoEnabled: true,
          passwordSignInEnabled: true,
          authenticated: false,
          sessionHeader: 'Authorization',
        });
        const { bearerToken, queryToken } = await signIn();
        expect((await (await get(app, '/api/v3/auth/status', bearerToken)).json()).authenticated).to.equal(true);
        // single use tokens are not for the header
        expect((await (await get(app, '/api/v3/auth/status', queryToken)).json()).authenticated).to.equal(false);
        expect((await (await get(app, '/api/v3/auth/status', 'not.a.jwt')).json()).authenticated).to.equal(false);
      });
    });

    describe('POST /api/v3/auth/signin', function () {
      it('returns session tokens for valid credentials, accepted by the API and the legacy routes', async function () {
        const { bearerToken } = await signIn();
        expect(app.log()).to.match(/Login success for user admin from remote ip [\d.:a-f]+$/m);
        expect((await post(app, '/api/v3/auth/token', undefined, bearerToken)).status).to.equal(200);
        expect((await get(app, '/apiv2/server/info', bearerToken)).status).to.equal(200);
      });

      it('returns the query token for a single use in urls', async function () {
        const { queryToken } = await signIn();
        const url = `/apiv2/server/info?redisCommanderQueryToken=${encodeURIComponent(queryToken)}`;
        expect((await app.fetch(url)).status).to.equal(200);
        expect((await app.fetch(url)).status).to.equal(401);
      });

      it('refuses wrong credentials with 401', async function () {
        for (const credentials of [
          { username: USER, password: 'wrong' },
          { username: 'other', password: PASSWORD },
          { username: '', password: '' },
        ]) {
          const body = await expectProblem(await post(app, '/api/v3/auth/signin', credentials), 401);
          expect(body.detail).to.equal('Wrong username or password');
        }
        expect(app.log()).to.match(/Login failed from remote ip [\d.:a-f]+$/m);
      });

      it('validates the request body', async function () {
        const body = await expectProblem(await post(app, '/api/v3/auth/signin', { username: USER }), 422);
        expect(body.errors.map((e) => e.path)).to.deep.equal([['password']]);
      });
    });

    describe('POST /api/v3/auth/sso', function () {
      it('exchanges a valid SSO token for session tokens, once', async function () {
        const accessToken = ssoToken();
        const { bearerToken } = await expectTokens(await post(app, '/api/v3/auth/sso', { accessToken }));
        expect(app.log()).to.include('remote sso login for user "user-1" (user@example.com, <name not set>)');
        expect((await post(app, '/api/v3/auth/token', undefined, bearerToken)).status).to.equal(200);
        const body = await expectProblem(await post(app, '/api/v3/auth/sso', { accessToken }), 401);
        expect(body.detail).to.equal('SSO token invalid, expired or already used');
      });

      it('refuses invalid SSO tokens with 401', async function () {
        const tokens = {
          expired: ssoToken({ expiresIn: -10 }),
          'other secret': ssoToken({}, 'other-secret'),
          'other issuer': ssoToken({ issuer: 'https://evil.example.com' }),
          'session token': jwt.sign({}, JWT_SECRET, { issuer: 'Redis Commander', subject: 'Session Token' }),
          'no jwt': 'not.a.jwt',
        };
        for (const [name, accessToken] of Object.entries(tokens)) {
          const res = await post(app, '/api/v3/auth/sso', { accessToken });
          expect(res.status, name).to.equal(401);
        }
      });

      it('validates the request body', async function () {
        await expectProblem(await post(app, '/api/v3/auth/sso', { accessToken: '' }), 422);
      });
    });

    describe('POST /api/v3/auth/token', function () {
      it('renews the session tokens', async function () {
        const { bearerToken } = await signIn();
        const renewed = await expectTokens(await post(app, '/api/v3/auth/token', undefined, bearerToken));
        expect(renewed.bearerToken).to.not.equal(bearerToken);
        expect((await post(app, '/api/v3/auth/token', undefined, renewed.bearerToken)).status).to.equal(200);
      });

      it('requires a valid session token', async function () {
        const { queryToken } = await signIn();
        for (const token of [undefined, 'not.a.jwt', queryToken]) {
          const res = await post(app, '/api/v3/auth/token', undefined, token);
          await expectProblem(res, 401);
          expect(res.headers.get('www-authenticate')).to.equal('Bearer realm="Redis Commander"');
        }
      });
    });

    it('is described in the OpenAPI document, only the renewal needs a session', async function () {
      const doc = await (await app.fetch('/api/v3/openapi.json')).json();
      expect(doc.paths['/api/v3/auth/status'].get.security).to.deep.equal([]);
      expect(doc.paths['/api/v3/auth/signin'].post.security).to.deep.equal([]);
      expect(doc.paths['/api/v3/auth/sso'].post.security).to.deep.equal([]);
      expect(doc.paths['/api/v3/auth/token'].post.security).to.deep.equal([{ session: [] }]);
      expect(doc.paths['/api/v3/auth/signin'].post.requestBody.content['application/json'].schema).to.deep.equal({
        $ref: '#/components/schemas/SignInRequest',
      });
      expect(Object.keys(doc.components.schemas)).to.include.members([
        'AuthStatus',
        'SessionTokens',
        'SignInRequest',
        'SsoSignInRequest',
      ]);
    });
  });

  describe('with http auth, SSO disabled, read-only mode', function () {
    let app;

    beforeAll(async function () {
      app = await startApp({ args: [...AUTH_ARGS, '--read-only'], env: { ...SSO_ENV, SSO_ENABLED: 'false' } });
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    it('refuses the SSO sign-in with 403', async function () {
      const body = await expectProblem(await post(app, '/api/v3/auth/sso', { accessToken: ssoToken() }), 403);
      expect(body.detail).to.equal('The SSO sign-in is not enabled');
      expect((await (await get(app, '/api/v3/auth/status')).json()).ssoEnabled).to.equal(false);
    });

    it('allows the sign-in and the renewal in read-only mode', async function () {
      const { bearerToken } = await expectTokens(
        await post(app, '/api/v3/auth/signin', { username: USER, password: PASSWORD }),
      );
      await expectTokens(await post(app, '/api/v3/auth/token', undefined, bearerToken));
    });
  });

  // GHSA-ffqj-cp2f-gx9w: SSO without username and password left the http auth disabled
  describe('with SSO only (no username and password)', function () {
    let app;

    beforeAll(async function () {
      app = await startApp({ env: SSO_ENV });
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    async function ssoSignIn() {
      return expectTokens(await post(app, '/api/v3/auth/sso', { accessToken: ssoToken() }));
    }

    it('requires the sign-in', async function () {
      expect(await (await get(app, '/api/v3/auth/status')).json()).to.deep.equal({
        signInRequired: true,
        ssoEnabled: true,
        passwordSignInEnabled: false,
        authenticated: false,
        sessionHeader: 'Authorization',
      });
    });

    it('refuses the API and the legacy routes without a session token', async function () {
      await expectProblem(await get(app, '/api/v3/connections'), 401);
      await expectProblem(await get(app, '/api/v3/connections', 'not.a.jwt'), 401);
      expect((await get(app, '/apiv2/server/info')).status).to.equal(401);
      expect((await app.fetch('/apiv2/server/info?redisCommanderQueryToken=x')).status).to.equal(401);
    });

    it('refuses invalid SSO tokens with 401', async function () {
      for (const accessToken of [
        'invalid.token.value',
        ssoToken({ expiresIn: -10 }),
        ssoToken({}, 'other-secret'),
        ssoToken({ issuer: 'https://evil.example.com' }),
      ]) {
        const body = await expectProblem(await post(app, '/api/v3/auth/sso', { accessToken }), 401);
        expect(body.detail).to.equal('SSO token invalid, expired or already used');
      }
    });

    it('refuses every sign-in with username and password, also empty ones', async function () {
      for (const credentials of [
        { username: '', password: '' },
        { username: 'undefined', password: 'undefined' },
        { username: 'admin', password: 'admin' },
      ]) {
        const body = await expectProblem(await post(app, '/api/v3/auth/signin', credentials), 401);
        expect(body.detail).to.equal('Wrong username or password');
      }
      expect(app.log()).to.include('no username and password configured');
      // legacy sign-in, with and without credentials
      for (const credentials of [{}, { username: '', password: '' }, { username: 'a', password: 'b' }]) {
        const res = await post(app, '/signin', credentials);
        expect(await res.json()).to.deep.equal({ ok: false });
      }
    });

    it('exchanges a valid SSO token for session tokens, accepted by the API and the legacy routes', async function () {
      const { bearerToken, queryToken } = await ssoSignIn();
      expect((await get(app, '/api/v3/connections', bearerToken)).status).to.equal(200);
      expect((await get(app, '/apiv2/server/info', bearerToken)).status).to.equal(200);
      expect((await (await get(app, '/api/v3/auth/status', bearerToken)).json()).authenticated).to.equal(true);
      expect((await post(app, '/api/v3/auth/token', undefined, bearerToken)).status).to.equal(200);
      const url = `/apiv2/server/info?redisCommanderQueryToken=${encodeURIComponent(queryToken)}`;
      expect((await app.fetch(url)).status).to.equal(200);
    });
  });

  describe('without http auth', function () {
    let app;

    beforeAll(async function () {
      app = await startApp();
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    it('needs no sign-in, every sign-in and renewal succeeds', async function () {
      const res = await get(app, '/api/v3/auth/status');
      expect(await res.json()).to.deep.equal({
        signInRequired: false,
        ssoEnabled: false,
        passwordSignInEnabled: false,
        authenticated: false,
        sessionHeader: 'Authorization',
      });
      await expectTokens(await post(app, '/api/v3/auth/signin', { username: 'any', password: 'thing' }));
      await expectTokens(await post(app, '/api/v3/auth/sso', { accessToken: 'anything' }));
      await expectTokens(await post(app, '/api/v3/auth/token'));
    });
  });
});
