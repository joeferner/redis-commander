// API integration tests: connections list, config, login (add a connection), detectDb, logout

import fs from 'fs';
import net from 'net';
import path from 'path';
import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

const TIMEOUT_MS = 15000;
const OTHER_DB = redisTestConfig.db === 14 ? 13 : 14;
const ACL_USER = 'redis-commander-test-login';

/** forwards TCP connections to the test Redis, can be stopped and started again on the same port */
function createRedisProxy() {
  const sockets = new Set();
  let server;
  let port;

  async function start() {
    server = net.createServer((client) => {
      const upstream = net.connect(redisTestConfig.port, redisTestConfig.host);
      for (const s of [client, upstream]) {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
        s.on('error', () => {});
      }
      client.pipe(upstream).pipe(client);
    });
    await new Promise((resolve) => server.listen(port || 0, '127.0.0.1', resolve));
    port = server.address().port;
  }

  async function stop() {
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    start,
    stop,
    get port() {
      return port;
    },
  };
}

describe('api: connections', function () {
  let app;
  let redis;

  /** login form as the UI sends it */
  function loginForm(fields = {}) {
    return {
      label: 'second',
      serverType: 'redis',
      hostname: redisTestConfig.host,
      port: String(redisTestConfig.port),
      dbIndex: String(OTHER_DB),
      username: '',
      password: '',
      redisTLS: 'no',
      sentinelPWType: 'none',
      sentinelTLS: 'no',
      ...fields,
    };
  }

  async function post(targetApp, urlPath, fields, { json = false } = {}) {
    const res = await targetApp.fetch(urlPath, {
      method: 'POST',
      headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
      body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, body: await res.json() };
  }

  async function login(targetApp, fields, options) {
    return post(targetApp, '/login', loginForm(fields), options);
  }

  async function detectDb(targetApp, fields) {
    return post(targetApp, '/login/detectDb', loginForm(fields));
  }

  async function logout(targetApp, connectionId) {
    const res = await targetApp.fetch(`/logout/${encodeURIComponent(connectionId)}`, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, text: await res.text() };
  }

  async function connections(targetApp) {
    return (await (await targetApp.fetch('/connections')).json()).connections;
  }

  async function connectionIds(targetApp) {
    return (await connections(targetApp)).map((c) => c.conId);
  }

  /** connections saved in the config dir of the app (the startup connection is saved at start) */
  function savedConnections(targetApp) {
    const file = path.join(targetApp.configDir, 'local-test.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).connections : null;
  }

  async function clientCount() {
    return (await redis.client('LIST')).split('\n').filter(Boolean).length;
  }

  async function waitFor(check, ms = 8000) {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error('timeout waiting for ' + check);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  const testConnId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;
  const otherConnId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${OTHER_DB}`;

  beforeAll(async function () {
    await flushTestDb();
    redis = await getTestRedis();
    await redis.call('ACL', 'SETUSER', ACL_USER, 'reset', 'on', '>secret', '~*', '+@all');
  });

  afterAll(async function () {
    if (redis) await redis.call('ACL', 'DELUSER', ACL_USER);
    await closeTestRedis();
  });

  // each test gets its own app, logins change the list of connections and the saved config
  beforeEach(async function () {
    app = await startApp();
  });

  afterEach(async function () {
    if (app) await app.stop();
    app = null;
  });

  describe('GET /connections', function () {
    it('lists the connections with the data shown in the UI', async function () {
      expect(await (await app.fetch('/connections')).json()).to.deep.equal({
        ok: true,
        connections: [
          {
            label: 'local',
            conId: testConnId,
            foldingChar: ':',
            options: {
              db: redisTestConfig.db,
              type: 'Standalone',
              host: redisTestConfig.host,
              port: redisTestConfig.port,
            },
          },
        ],
      });
    });
  });

  describe('GET /config', function () {
    it('returns the UI settings without connections', async function () {
      const body = await (await app.fetch('/config')).json();
      expect(body).to.include({ foldingChar: ':', locked: false, cliOpen: false });
      expect(body).to.not.have.property('connections');
    });
  });

  describe('POST /login', function () {
    it('adds a connection, sent as form like the UI does', async function () {
      expect((await login(app)).body).to.deep.equal({ ok: true });
      const added = (await connections(app))[1];
      expect(added).to.deep.equal({
        label: 'second',
        conId: otherConnId,
        foldingChar: ':',
        options: { db: OTHER_DB, type: 'Standalone', host: redisTestConfig.host, port: redisTestConfig.port },
      });
      // the new connection is used by the other routes
      const tree = await app.fetch(`/apiv2/keystree/${encodeURIComponent(otherConnId)}`);
      expect(tree.status).to.equal(200);
    });

    it('accepts JSON bodies', async function () {
      expect((await login(app, {}, { json: true })).body).to.deep.equal({ ok: true });
      expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
    });

    it('saves the connection in the config dir, port and db as numbers', async function () {
      await login(app);
      // without the connection of the command line, kept in memory only (#602)
      const saved = savedConnections(app);
      expect(saved).to.have.length(1);
      expect(saved[0]).to.deep.equal({
        label: 'second',
        host: redisTestConfig.host,
        port: redisTestConfig.port,
        dbIndex: OTHER_DB,
        username: null,
        password: '',
      });
    });

    it('does not save the connection with --nosave', async function () {
      await app.stop();
      app = await startApp({ args: ['--nosave'] });
      expect((await login(app)).body).to.deep.equal({ ok: true });
      expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
      expect(savedConnections(app)).to.equal(null, 'no file written');
    });

    it('does not add a connection twice', async function () {
      await login(app);
      expect((await login(app, { label: 'again' })).body).to.deep.equal({
        ok: true,
        message: 'already logged in to this server and db',
      });
      expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
    });

    it('defaults to port 6379 and db 0 if missing', async function () {
      const res = await login(app, { hostname: 'localhost', port: '', dbIndex: '', label: 'defaults' });
      // nothing listens on localhost:6379 in CI, only the connection id is checked
      expect(res.body.message || '').to.not.match(/invalid (port|database)/);
      if (res.body.ok) expect(await connectionIds(app)).to.include('R:localhost:6379:0');
    });

    it('logs in with Redis username and password', async function () {
      const res = await login(app, { username: ACL_USER, password: 'secret', label: 'acl' });
      expect(res.body).to.deep.equal({ ok: true });
      expect(savedConnections(app)[0]).to.include({ username: ACL_USER, password: 'secret' });
    });

    describe('invalid input', function () {
      for (const [field, values, message] of [
        ['dbIndex', ['abc', '-1', '1.5', '1e3'], 'invalid database index'],
        ['port', ['abc', '0', '65536'], 'invalid port'],
      ]) {
        it(`refuses an invalid ${field}`, async function () {
          for (const value of values) {
            const res = await login(app, { [field]: value });
            expect(res.status, value).to.equal(200);
            expect(res.body, value).to.deep.equal({ ok: false, message });
          }
          // before: dbIndex "abc" was saved and crashed the server (unhandled "SELECT NaN")
          expect((await app.fetch('/healthcheck')).status).to.equal(200);
          expect(await connectionIds(app)).to.deep.equal([testConnId]);
          expect(savedConnections(app)).to.equal(null, 'no file written');
        });
      }

      it('refuses a missing hostname', async function () {
        const form = loginForm();
        delete form.hostname;
        const res = await post(app, '/login', form);
        expect(res.body).to.deep.equal({ ok: false, message: 'invalid or missing hostname or socket path' });
      });
    });

    describe('connection errors', function () {
      it('answers with the error if Redis is not reachable and stops connecting', async function () {
        const res = await login(app, { hostname: '127.0.0.1', port: '1' });
        expect(res.body.ok).to.equal(false);
        expect(res.body.message).to.match(/^invalid login: connect ECONNREFUSED 127\.0\.0\.1:1$/);
        expect(await connectionIds(app)).to.deep.equal([testConnId]);
        expect(savedConnections(app)).to.equal(null, 'no file written');

        // before: the client kept reconnecting every second
        await new Promise((resolve) => setTimeout(resolve, 2500));
        expect(app.log().match(/Invalid Login/g)).to.have.length(1);
      });

      it('answers with the error for a wrong password', async function () {
        const before = await clientCount();
        const res = await login(app, { username: ACL_USER, password: 'wrong' });
        expect(res.body.ok).to.equal(false);
        expect(res.body.message).to.match(/^invalid login: WRONGPASS/);
        expect(await connectionIds(app)).to.deep.equal([testConnId]);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(await clientCount()).to.equal(before);
      });

      it('reconnects an added connection after a network error', async function () {
        // before: the first error after the login disconnected the client for good
        const proxy = createRedisProxy();
        await proxy.start();
        try {
          expect((await login(app, { hostname: '127.0.0.1', port: String(proxy.port) })).body).to.deep.equal({
            ok: true,
          });
          const id = `R:127.0.0.1:${proxy.port}:${OTHER_DB}`;
          const treeStatus = async () =>
            (await app.fetch(`/apiv2/keystree/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(2000) }))
              .status;
          expect(await treeStatus()).to.equal(200);

          await proxy.stop();
          await waitFor(() => app.log().includes(`setUpConnection (${id}) Redis error`));
          await proxy.start();
          await waitFor(async () => (await treeStatus().catch(() => 0)) === 200);
        } finally {
          await proxy.stop().catch(() => {});
        }
      });
    });
  });

  describe('POST /login/detectDb', function () {
    it('returns the server and the databases holding keys', async function () {
      await redis.set('k', 'v');
      const res = await detectDb(app);
      expect(res.status).to.equal(200);
      expect(res.body).to.include({ ok: true, server: `standalone ${redisTestConfig.host}` });
      expect(res.body.dbs.max).to.equal(16);
      expect(res.body.dbs.used).to.deep.include({
        dbIndex: String(redisTestConfig.db),
        keys: res.body.dbs.used.find((db) => db.dbIndex === String(redisTestConfig.db)).keys,
      });
      expect(res.body.dbs.used.find((db) => db.dbIndex === String(redisTestConfig.db)).keys).to.match(/^keys=2,/);
    });

    it('does not add a connection and closes its Redis connection', async function () {
      const before = await clientCount();
      await detectDb(app);
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
      await waitFor(async () => (await clientCount()) === before);
    });

    it('answers with the error if Redis is not reachable', async function () {
      const res = await detectDb(app, { hostname: '127.0.0.1', port: '1' });
      expect(res.body).to.deep.equal({
        ok: false,
        message: 'Error connecting to Redis to get all databases used: connect ECONNREFUSED 127.0.0.1:1',
      });
    });

    it('answers with the error for a wrong password', async function () {
      const res = await detectDb(app, { username: ACL_USER, password: 'wrong' });
      expect(res.body.ok).to.equal(false);
      expect(res.body.message).to.match(/WRONGPASS/);
    });

    it('refuses an invalid port', async function () {
      expect((await detectDb(app, { port: 'x' })).body).to.deep.equal({ ok: false, message: 'invalid port' });
    });
  });

  describe('POST /logout/:connectionId', function () {
    it('removes an added connection from the list and the saved config, closes its Redis connection', async function () {
      await login(app);
      const before = await clientCount();
      expect(await logout(app, otherConnId)).to.deep.equal({ status: 200, text: 'OK' });
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
      expect(savedConnections(app)).to.deep.equal([]);
      await waitFor(async () => (await clientCount()) === before - 1);
    });

    it('removes the connection given at startup', async function () {
      expect(await logout(app, testConnId)).to.deep.equal({ status: 200, text: 'OK' });
      expect(await connectionIds(app)).to.deep.equal([]);
      expect((await app.fetch(`/apiv2/keystree/${encodeURIComponent(testConnId)}`)).status).to.equal(404);
    });

    it('removes several connections one after the other', async function () {
      await login(app);
      expect((await logout(app, otherConnId)).status).to.equal(200);
      expect((await logout(app, testConnId)).status).to.equal(200);
      expect(await connectionIds(app)).to.deep.equal([]);
      expect(savedConnections(app)).to.deep.equal([]);
    });

    it('returns 404 for an unknown connection', async function () {
      // before: 500 with an HTML stack trace
      expect(await logout(app, 'R:unknown:1:0')).to.deep.equal({
        status: 404,
        text: 'Could not remove connection R:unknown:1:0.',
      });
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
    });
  });
});
