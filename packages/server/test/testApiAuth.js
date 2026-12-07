// API integration tests: http auth (signin, JWT session tokens), SSO token exchange, read-only mode

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

const USER = 'admin';
const PASSWORD = 'secret pw';
const JWT_SECRET = 'jwt-secret-for-tests';
const SSO_SECRET = 'sso-shared-secret-for-tests';
const SSO_ISSUER = 'https://idp.example.com';

/** app config given via NODE_CONFIG, it overrides the config files */
function nodeConfig(cfg) {
  return { NODE_CONFIG: JSON.stringify(cfg) };
}

/** session token as signed by the app, options can override the claims */
function sessionToken(payload = {}, options = {}, secret = JWT_SECRET) {
  return jwt.sign(payload, secret, {
    issuer: 'Redis Commander',
    subject: 'Session Token',
    expiresIn: 60,
    algorithm: 'HS256',
    jwtid: crypto.randomUUID(),
    ...options,
  });
}

function ssoToken(payload = {}, options = {}, secret = SSO_SECRET) {
  return jwt.sign({ email: 'user@example.com', ...payload }, secret, {
    issuer: SSO_ISSUER,
    subject: 'user-1',
    expiresIn: 60,
    algorithm: 'HS256',
    ...options,
  });
}

describe('api: auth', function () {
  let connPath;

  beforeAll(async function () {
    await flushTestDb();
    connPath = encodeURIComponent(`R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`);
  });

  afterAll(closeTestRedis);

  async function signin(app, fields, { json = true, headers = {} } = {}) {
    const res = await app.fetch('/signin', {
      method: 'POST',
      headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded', ...headers },
      body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString(),
    });
    return { status: res.status, body: await res.json() };
  }

  /** GET with optional bearer token, returns status and text */
  async function get(app, urlPath, token, headerName = 'Authorization') {
    const res = await app.fetch(urlPath, { headers: token ? { [headerName]: `Bearer ${token}` } : {} });
    return { status: res.status, text: await res.text() };
  }

  describe('http auth disabled (default)', function () {
    let app;

    beforeAll(async function () {
      app = await startApp();
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    it('allows all routes without token', async function () {
      expect((await get(app, '/connections')).status).to.equal(200);
      expect((await get(app, `/apiv2/keystree/${connPath}`)).status).to.equal(200);
    });

    it('signin returns tokens without credentials', async function () {
      const res = await signin(app, {});
      expect(res.body).to.include({ ok: true });
      expect(res.body.bearerToken).to.be.a('string');
      expect(res.body.queryToken).to.be.a('string');
    });

    it('ignores invalid tokens', async function () {
      expect((await get(app, '/connections', 'invalid')).status).to.equal(200);
    });
  });

  describe('http auth enabled', function () {
    let app;

    beforeAll(async function () {
      app = await startApp({
        args: ['--http-auth-username', USER, '--http-auth-password', PASSWORD],
        env: nodeConfig({ server: { httpAuth: { jwtSecret: JWT_SECRET } } }),
      });
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    describe('without token', function () {
      it('refuses API routes with 401', async function () {
        for (const urlPath of [
          '/connections',
          '/config',
          `/apiv2/keystree/${connPath}`,
          `/apiv1/keystree/${connPath}`,
          '/apiv2/server/info',
          `/tools/export?connection=${connPath}`,
        ]) {
          expect(await get(app, urlPath), urlPath).to.deep.equal({
            status: 401,
            text: 'Unauthorized - Missing Token',
          });
        }
      });

      it('refuses writes with 401', async function () {
        const redis = await getTestRedis();
        const res = await app.fetch(`/apiv2/exec/${connPath}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cmd: 'SET k v' }),
        });
        expect(res.status).to.equal(401);
        expect(await redis.exists('k')).to.equal(0);
      });

      it('serves the web client and the healthcheck', async function () {
        // public; 404 when the client is not built (the server tests do not build it)
        expect((await get(app, '/')).status).to.be.oneOf([200, 404]);
        expect(await get(app, '/healthcheck')).to.deep.equal({ status: 200, text: 'ok\n' });
      });
    });

    describe('POST /signin', function () {
      it('returns a bearer and a query token for valid credentials', async function () {
        const res = await signin(app, { username: USER, password: PASSWORD });
        expect(res.status).to.equal(200);
        expect(res.body.ok).to.equal(true);
        const bearer = jwt.verify(res.body.bearerToken, JWT_SECRET);
        expect(bearer).to.include({ iss: 'Redis Commander', sub: 'Session Token' });
        expect(bearer.exp - bearer.iat).to.equal(60);
        expect(bearer).to.not.have.property('singleUse');
        expect(jwt.verify(res.body.queryToken, JWT_SECRET)).to.include({ singleUse: true });
      });

      it('returns different tokens on each call', async function () {
        // before: tokens signed in the same second were equal, a single use token could already be used
        const [a, b] = await Promise.all([
          signin(app, { username: USER, password: PASSWORD }),
          signin(app, { username: USER, password: PASSWORD }),
        ]);
        expect(a.body.queryToken).to.not.equal(b.body.queryToken);
        expect(a.body.bearerToken).to.not.equal(b.body.bearerToken);
        const url = (token) => `/connections?redisCommanderQueryToken=${token}`;
        expect((await get(app, url(a.body.queryToken))).status).to.equal(200);
        expect((await get(app, url(b.body.queryToken))).status).to.equal(200);
      });

      it('accepts form-encoded bodies', async function () {
        expect((await signin(app, { username: USER, password: PASSWORD }, { json: false })).body.ok).to.equal(true);
      });

      it('refuses wrong credentials', async function () {
        for (const fields of [
          { username: USER, password: 'wrong' },
          { username: 'wrong', password: PASSWORD },
          { username: USER, password: '' },
          { username: USER },
          { password: PASSWORD },
          { username: USER.toUpperCase(), password: PASSWORD },
          { username: [USER], password: { pw: PASSWORD } },
          {},
        ]) {
          expect(await signin(app, fields), JSON.stringify(fields)).to.deep.equal({
            status: 200,
            body: { ok: false },
          });
        }
      });

      it('returns new tokens for a valid bearer token (token refresh used by the UI)', async function () {
        const res = await signin(app, {}, { headers: { Authorization: `Bearer ${sessionToken()}` } });
        expect(res.body.ok).to.equal(true);
        expect(res.body.bearerToken).to.be.a('string');
      });

      it('does not refresh with an invalid bearer token', async function () {
        for (const token of ['', 'invalid', sessionToken({}, { expiresIn: -10 })]) {
          const res = await signin(app, {}, { headers: { Authorization: `Bearer ${token}` } });
          expect(res.body, token).to.deep.equal({ ok: false });
        }
      });
    });

    describe('bearer token', function () {
      it('allows API routes with a token from signin', async function () {
        const { body } = await signin(app, { username: USER, password: PASSWORD });
        expect((await get(app, '/connections', body.bearerToken)).status).to.equal(200);
        expect((await get(app, `/apiv2/keystree/${connPath}`, body.bearerToken)).status).to.equal(200);
        // can be used more than once
        expect((await get(app, '/connections', body.bearerToken)).status).to.equal(200);
      });

      it('accepts "bearer" in any case', async function () {
        const res = await app.fetch('/connections', { headers: { Authorization: `bearer ${sessionToken()}` } });
        expect(res.status).to.equal(200);
      });

      it('refuses invalid, expired and forged tokens', async function () {
        const now = Math.floor(Date.now() / 1000);
        const tokens = {
          garbage: 'not.a.token',
          expired: sessionToken({}, { expiresIn: -10 }),
          'other secret': sessionToken({}, {}, 'other-secret'),
          'other issuer': sessionToken({}, { issuer: 'someone' }),
          'other subject': sessionToken({}, { subject: 'admin' }),
          'other algorithm': sessionToken({}, { algorithm: 'HS512' }),
          'not yet valid': sessionToken({ nbf: now + 30 }),
          'alg none': jwt.sign({ iss: 'Redis Commander', sub: 'Session Token' }, null, { algorithm: 'none' }),
          'sso token': ssoToken(),
        };
        for (const [name, token] of Object.entries(tokens)) {
          expect(await get(app, '/connections', token), name).to.deep.equal({
            status: 401,
            text: 'Unauthorized - Token Invalid or Expired',
          });
        }
      });

      it('refuses an empty bearer token or another scheme', async function () {
        for (const value of ['Bearer', 'Bearer ', `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`]) {
          const res = await app.fetch('/connections', { headers: { Authorization: value } });
          expect(res.status, value).to.equal(401);
        }
      });
    });

    describe('query token (single use, for downloads and form posts)', function () {
      it('is accepted once as query parameter', async function () {
        const { body } = await signin(app, { username: USER, password: PASSWORD });
        const url = `/tools/export?connection=${connPath}&redisCommanderQueryToken=${body.queryToken}`;
        expect((await get(app, url)).status).to.equal(200);
        expect(await get(app, url)).to.deep.equal({ status: 401, text: 'Unauthorized - Token Invalid or Expired' });
      });

      it('is accepted once in the body', async function () {
        const queryToken = sessionToken({ singleUse: true });
        const post = () =>
          app.fetch('/tools/import', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              connection: decodeURIComponent(connPath),
              data: '',
              redisCommanderQueryToken: queryToken,
            }).toString(),
          });
        expect((await post()).status).to.equal(200);
        expect((await post()).status).to.equal(401);
      });

      it('is single use as bearer token too', async function () {
        const queryToken = sessionToken({ singleUse: true });
        expect((await get(app, '/connections', queryToken)).status).to.equal(200);
        expect((await get(app, '/connections', queryToken)).status).to.equal(401);
      });

      it('takes precedence over the bearer token', async function () {
        const res = await get(app, '/connections?redisCommanderQueryToken=invalid', sessionToken());
        expect(res.status).to.equal(401);
      });

      it('refuses a query parameter given twice', async function () {
        const token = sessionToken();
        const res = await get(app, `/connections?redisCommanderQueryToken=${token}&redisCommanderQueryToken=${token}`);
        expect(res.status).to.equal(401);
      });
    });
  });

  describe('http auth options', function () {
    let app;

    afterEach(async function () {
      if (app) await app.stop();
      app = null;
    });

    it('accepts a bcrypt password hash', async function () {
      app = await startApp({
        args: ['--http-auth-username', USER, '--http-auth-password-hash', bcrypt.hashSync(PASSWORD, 4)],
      });
      expect((await signin(app, { username: USER, password: PASSWORD })).body.ok).to.equal(true);
      expect((await signin(app, { username: USER, password: 'wrong' })).body.ok).to.equal(false);
    });

    it('is disabled with a username but without password', async function () {
      app = await startApp({ args: ['--http-auth-username', USER] });
      expect((await get(app, '/connections')).status).to.equal(200);
    });

    it('uses a random JWT secret if none is configured', async function () {
      app = await startApp({ args: ['--http-auth-username', USER, '--http-auth-password', PASSWORD] });
      const { body } = await signin(app, { username: USER, password: PASSWORD });
      expect(() => jwt.verify(body.bearerToken, JWT_SECRET)).to.throw('invalid signature');
      expect((await get(app, '/connections', body.bearerToken)).status).to.equal(200);
      expect((await get(app, '/connections', sessionToken())).status).to.equal(401);
    });

    it('reads the token from another header (NAUGHTY_ISTIO_WORKAROUND_HEADER)', async function () {
      app = await startApp({
        args: ['--http-auth-username', USER, '--http-auth-password', PASSWORD],
        env: {
          NAUGHTY_ISTIO_WORKAROUND_HEADER: 'X-Redis-Commander-Auth',
          ...nodeConfig({ server: { httpAuth: { jwtSecret: JWT_SECRET } } }),
        },
      });
      expect((await get(app, '/connections', sessionToken(), 'X-Redis-Commander-Auth')).status).to.equal(200);
      expect((await get(app, '/connections', sessionToken(), 'Authorization')).status).to.equal(401);
    });

    it('uses another signin path (SIGNIN_PATH)', async function () {
      app = await startApp({
        args: ['--http-auth-username', USER, '--http-auth-password', PASSWORD],
        env: { SIGNIN_PATH: 'login-here' },
      });
      const res = await app.fetch('/login-here', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: USER, password: PASSWORD }),
      });
      expect((await res.json()).ok).to.equal(true);
      expect(
        (await signin(app, { username: USER, password: PASSWORD }).catch(() => ({ status: 401 }))).status,
      ).to.equal(401);
    });
  });

  describe('SSO', function () {
    let app;
    const ssoEnv = (extra = {}) => ({
      SSO_ENABLED: 'true',
      SSO_JWT_SECRET: SSO_SECRET,
      SSO_ISSUER,
      ...nodeConfig({ server: { httpAuth: { jwtSecret: JWT_SECRET } } }),
      ...extra,
    });
    const authArgs = ['--http-auth-username', USER, '--http-auth-password', PASSWORD];

    /**
     * GET or POST /sso, which passes the token on to the web client in the fragment of the redirect; signs in with
     * it like the client (POST /api/v3/auth/sso). Returns the status of the sign-in (or of /sso without a token in
     * the redirect), the redirect location without its fragment and the session token.
     */
    async function sso(targetApp, token, { method = 'GET' } = {}) {
      const res =
        method === 'GET'
          ? await targetApp.fetch(`/sso?access_token=${encodeURIComponent(token)}`, { redirect: 'manual' })
          : await targetApp.fetch('/sso', {
              method,
              redirect: 'manual',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ access_token: token }).toString(),
            });
      const location = res.headers.get('location');
      if (res.status !== 303) return { status: res.status, location, bearerToken: null };
      const passed = new URLSearchParams(new URL(location, 'http://localhost').hash.slice(1)).get('sso_token');
      if (passed === null) return { status: res.status, location, bearerToken: null };
      expect(passed).to.equal(token);
      const signIn = await targetApp.fetch('/api/v3/auth/sso', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accessToken: passed }),
      });
      const body = await signIn.json();
      return {
        status: signIn.status,
        location: location.replace(/#.*/, ''),
        bearerToken: signIn.ok ? body.bearerToken : null,
      };
    }

    afterEach(async function () {
      if (app) await app.stop();
      app = null;
    });

    it('exchanges a valid SSO token for session tokens, once', async function () {
      app = await startApp({ args: authArgs, env: ssoEnv() });
      const token = ssoToken();
      const res = await sso(app, token);
      expect(res.status).to.equal(200);
      expect(jwt.verify(res.bearerToken, JWT_SECRET)).to.include({ sub: 'Session Token' });
      expect((await get(app, '/connections', res.bearerToken)).status).to.equal(200);
      expect(app.log()).to.include('remote sso login for user "user-1" (user@example.com, <name not set>)');

      expect(await sso(app, token)).to.deep.equal({ status: 401, location: '/', bearerToken: null });
    });

    it('accepts the SSO token in a POST body', async function () {
      app = await startApp({ args: authArgs, env: ssoEnv() });
      expect((await sso(app, ssoToken(), { method: 'POST' })).bearerToken).to.be.a('string');
    });

    it('refuses other methods with 415', async function () {
      app = await startApp({ args: authArgs, env: ssoEnv() });
      expect((await sso(app, ssoToken(), { method: 'PUT' })).status).to.equal(415);
    });

    it('refuses invalid SSO tokens', async function () {
      app = await startApp({ args: authArgs, env: ssoEnv() });
      // without a token /sso only opens the web client
      expect(await sso(app, '')).to.deep.equal({ status: 303, location: '/', bearerToken: null });
      const tokens = {
        garbage: 'not.a.token',
        expired: ssoToken({}, { expiresIn: -10 }),
        'other secret': ssoToken({}, {}, 'other-secret'),
        'other issuer': ssoToken({}, { issuer: 'https://evil.example.com' }),
        'algorithm not allowed': ssoToken({}, { algorithm: 'HS256' }, SSO_SECRET).replace(/^[^.]+/, () =>
          Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
        ),
        'session token': sessionToken(),
      };
      for (const [name, token] of Object.entries(tokens)) {
        expect(await sso(app, token), name).to.deep.equal({ status: 401, location: '/', bearerToken: null });
      }
    });

    it('checks audience and subject if configured', async function () {
      app = await startApp({ args: authArgs, env: ssoEnv({ SSO_AUDIENCE: 'redis-commander', SSO_SUBJECT: 'user-1' }) });
      expect((await sso(app, ssoToken({}, { audience: 'other' }))).status).to.equal(401);
      expect((await sso(app, ssoToken({}, { audience: 'redis-commander', subject: 'user-2' }))).status).to.equal(401);
      expect((await sso(app, ssoToken({}, { audience: 'redis-commander' }))).status).to.equal(200);
    });

    it('validates tokens signed with a private key (SSO_JWT_PUBLIC_KEY)', async function () {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      app = await startApp({
        args: authArgs,
        env: ssoEnv({
          SSO_JWT_SECRET: '',
          SSO_JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
          SSO_JWT_ALGORITHMS: 'ES256',
        }),
      });
      expect((await sso(app, ssoToken({}, { algorithm: 'ES256' }, privateKey))).status).to.equal(200);
      // the public key must not be usable as HMAC secret
      expect(
        (await sso(app, ssoToken({}, {}, publicKey.export({ type: 'spki', format: 'pem' })).toString())).status,
      ).to.equal(401);
    });

    it('refuses the sign-in if SSO is disabled', async function () {
      app = await startApp({ args: authArgs, env: ssoEnv({ SSO_ENABLED: 'false' }) });
      expect((await sso(app, ssoToken())).status).to.equal(403);
    });

    it('redirects to the web client without a token', async function () {
      app = await startApp({ env: ssoEnv({ SSO_ENABLED: 'false' }) });
      expect(await sso(app, '')).to.deep.equal({ status: 303, location: '/', bearerToken: null });
    });
  });

  describe('read-only mode', function () {
    let app;
    let redis;
    const key = 'ro:key';

    beforeAll(async function () {
      app = await startApp({ args: ['--read-only'] });
      redis = await getTestRedis();
    });

    afterAll(async function () {
      if (app) await app.stop();
    });

    beforeEach(async function () {
      await flushTestDb();
      await redis.set(key, 'v');
    });

    const json = (body) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const writeRoutes = () => {
      const k = encodeURIComponent(key);
      const member = { connectionId: decodeURIComponent(connPath), key, value: 'x', index: 0, oldValue: 'v' };
      return [
        ['POST', `/apiv2/key/${connPath}/${k}`, json({ type: 'string', stringValue: 'x' })],
        ['POST', `/apiv2/key/${connPath}/${k}?action=delete`, json({})],
        ['PATCH', `/apiv2/key/${connPath}/${k}`, json({ key: 'ro:new' })],
        ['POST', `/apiv2/keys/${connPath}/ro:*?action=delete`, json({})],
        ['POST', `/apiv1/key/${connPath}/${k}`, json({ type: 'string', stringValue: 'x' })],
        ['POST', `/apiv1/keys/${connPath}/ro:*?action=delete`, json({})],
        ['POST', '/apiv2/list/value', json(member)],
        ['PUT', '/apiv2/list/value', json(member)],
        ['DELETE', '/apiv2/list/value', json(member)],
        ['POST', '/apiv2/set/member', json(member)],
        ['DELETE', '/apiv2/set/member', json(member)],
        ['POST', '/apiv2/zset/member', json({ ...member, score: 1 })],
        ['POST', '/apiv2/hash/field', json({ ...member, field: 'f' })],
        ['POST', '/apiv2/xset/member', json({ ...member, field: 'f', timestamp: '*' })],
        ['POST', '/apiv1/listvalue/', json(member)],
        ['POST', '/apiv1/setmember/', json(member)],
        ['POST', '/apiv1/editHashRow', json({ ...member, field: 'f' })],
        ['POST', '/tools/import', json({ connection: decodeURIComponent(connPath), data: `SET ${key} x` })],
      ];
    };

    it('refuses every write route with 403', async function () {
      for (const [method, urlPath, init] of writeRoutes()) {
        const res = await app.fetch(urlPath, { method, ...init });
        expect(res.status, `${method} ${urlPath}`).to.equal(403);
        expect(await res.json(), `${method} ${urlPath}`).to.deep.equal({ status: 'FAIL', message: 'read-only mode' });
      }
      expect(await redis.get(key)).to.equal('v');
      expect(await redis.dbsize()).to.equal(2);
    });

    it('allows reading', async function () {
      expect((await get(app, `/apiv2/key/${connPath}/${encodeURIComponent(key)}`)).status).to.equal(200);
      expect((await get(app, `/apiv2/keystree/${connPath}`)).status).to.equal(200);
      expect((await get(app, `/tools/export?connection=${connPath}`)).status).to.equal(200);
    });

    it('tells the web client, which hides the edit buttons', async function () {
      const settings = await app.fetch('/api/v3/config');
      expect((await settings.json()).readOnly).to.equal(true);
    });
  });
});
