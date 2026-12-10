// API v3 integration tests of the ConnectionsController: list, add, detect the databases of a server, remove; and the
// mapping of new connections of the API to the connection config (all connection types, TLS)

import fs from 'fs';
import path from 'path';
import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect } from 'vitest';
import { connectionConfig } from '../build/lib/api/controllers/connections.js';
import { NewConnection } from '../build/lib/api/schemas/index.js';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

const TIMEOUT_MS = 15000;
const OTHER_DB = redisTestConfig.db === 14 ? 13 : 14;
const ACL_USER = 'redis-commander-test-v3';

const testConnId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;
const otherConnId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${OTHER_DB}`;

/** a new standalone connection to the other test database */
function newConnection(fields = {}) {
  return {
    type: 'standalone',
    label: 'second',
    host: redisTestConfig.host,
    port: redisTestConfig.port,
    db: OTHER_DB,
    ...fields,
  };
}

/** POST with a JSON body */
function post(app, urlPath, body) {
  return app.fetch(urlPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** DELETE a connection */
function remove(app, connectionId) {
  return app.fetch(`/api/v3/connections/${encodeURIComponent(connectionId)}`, {
    method: 'DELETE',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** expects a Problem Details response, returns its body */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  return res.json();
}

async function connectionIds(app) {
  return (await (await app.fetch('/api/v3/connections')).json()).map((c) => c.id);
}

/** connections saved in the config dir of the app (the startup connection is saved at start) */
function savedConnections(app) {
  const file = path.join(app.configDir, 'local-test.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).connections : null;
}

async function waitFor(check, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timeout waiting for ' + check);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe('API v3 connections', function () {
  let app;
  let redis;

  async function clientCount() {
    return (await redis.client('LIST')).split('\n').filter(Boolean).length;
  }

  beforeAll(async function () {
    await flushTestDb();
    redis = await getTestRedis();
    await redis.call('ACL', 'SETUSER', ACL_USER, 'reset', 'on', '>secret', '~*', '+@all');
  });

  afterAll(async function () {
    if (redis) await redis.call('ACL', 'DELUSER', ACL_USER);
    await closeTestRedis();
  });

  // each test gets its own app, adding connections changes the list and the saved config
  beforeEach(async function () {
    app = await startApp();
  });

  afterEach(async function () {
    if (app) await app.stop();
    app = null;
  });

  describe('GET /api/v3/connections', function () {
    it('lists the connections', async function () {
      const res = await app.fetch('/api/v3/connections');
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal([
        {
          id: testConnId,
          label: 'local',
          type: 'standalone',
          host: redisTestConfig.host,
          port: redisTestConfig.port,
          db: redisTestConfig.db,
          tls: false,
          foldingChar: ':',
        },
      ]);
    });
  });

  describe('POST /api/v3/connections', function () {
    it('adds a connection, used by the other routes', async function () {
      const res = await post(app, '/api/v3/connections', newConnection());
      expect(res.status).to.equal(201);
      expect(await res.json()).to.deep.equal({
        id: otherConnId,
        label: 'second',
        type: 'standalone',
        host: redisTestConfig.host,
        port: redisTestConfig.port,
        db: OTHER_DB,
        tls: false,
        foldingChar: ':',
      });
      expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
      expect((await app.fetch(`/apiv2/keystree/${encodeURIComponent(otherConnId)}`)).status).to.equal(200);
    });

    it('saves the connection in the config dir', async function () {
      await post(app, '/api/v3/connections', newConnection({ username: ACL_USER, password: 'secret' }));
      // without the connection of the command line, kept in memory only (#602)
      expect(savedConnections(app)).to.have.length(1);
      expect(savedConnections(app)[0]).to.deep.equal({
        label: 'second',
        host: redisTestConfig.host,
        port: redisTestConfig.port,
        dbIndex: OTHER_DB,
        username: ACL_USER,
        password: 'secret',
      });
    });

    it('does not save the connection with --nosave', async function () {
      await app.stop();
      app = await startApp({ args: ['--nosave'] });
      expect((await post(app, '/api/v3/connections', newConnection())).status).to.equal(201);
      expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
      expect(savedConnections(app)).to.equal(null, 'no file written');
    });

    it('refuses a server and database already connected with 409', async function () {
      await post(app, '/api/v3/connections', newConnection());
      const body = await expectProblem(await post(app, '/api/v3/connections', newConnection({ label: 'again' })), 409);
      expect(body.detail).to.equal('This server and database is already connected');
      expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
    });

    it('validates the request', async function () {
      for (const [name, body, errorPath] of [
        ['missing host', { type: 'standalone' }, ['host']],
        ['port 0', newConnection({ port: 0 }), ['port']],
        ['port as text', newConnection({ port: '6379' }), ['port']],
        ['negative db', newConnection({ db: -1 }), ['db']],
        ['fractional db', newConnection({ db: 1.5 }), ['db']],
        ['unknown type', { type: 'other', host: 'x' }, ['type']],
        ['relative socket path', { type: 'socket', path: 'redis.sock' }, ['path']],
        ['sentinel without sentinels', { type: 'sentinel', sentinels: [] }, ['sentinels']],
        ['cluster without nodes', { type: 'cluster' }, ['nodes']],
      ]) {
        const problem = await expectProblem(await post(app, '/api/v3/connections', body), 422);
        expect(problem.errors.map((e) => e.path)).to.deep.include(errorPath, name);
      }
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
      expect(savedConnections(app)).to.equal(null, 'no file written');
    });

    it('answers 422 if Redis is not reachable and stops connecting', async function () {
      const res = await post(app, '/api/v3/connections', newConnection({ host: '127.0.0.1', port: 1 }));
      const body = await expectProblem(res, 422);
      expect(body.detail).to.equal('Cannot connect: connect ECONNREFUSED 127.0.0.1:1');
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
      await new Promise((resolve) => setTimeout(resolve, 2500));
      expect(app.log().match(/Invalid Login/g)).to.have.length(1);
    });

    it('answers 422 for a wrong password and closes its Redis connection', async function () {
      const before = await clientCount();
      const res = await post(app, '/api/v3/connections', newConnection({ username: ACL_USER, password: 'wrong' }));
      expect((await expectProblem(res, 422)).detail).to.match(/^Cannot connect: WRONGPASS/);
      await waitFor(async () => (await clientCount()) === before);
    });
  });

  describe('POST /api/v3/connections/detect-databases', function () {
    it('returns the server and the databases holding keys, adds no connection', async function () {
      await redis.set('a', '1');
      await redis.set('b', '2');
      const before = await clientCount();
      const res = await post(app, '/api/v3/connections/detect-databases', newConnection());
      expect(res.status).to.equal(200);
      const body = await res.json();
      expect(body.server).to.equal(`standalone ${redisTestConfig.host}`);
      expect(body.max).to.equal(16);
      expect(body.databases).to.deep.include({ db: redisTestConfig.db, keys: await redis.dbsize() });
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
      await waitFor(async () => (await clientCount()) === before);
    });

    it('answers 422 if Redis is not reachable or the password is wrong', async function () {
      let body = await expectProblem(
        await post(app, '/api/v3/connections/detect-databases', newConnection({ host: '127.0.0.1', port: 1 })),
        422,
      );
      expect(body.detail).to.equal(
        'Cannot connect: Error connecting to Redis to get all databases used: connect ECONNREFUSED 127.0.0.1:1',
      );
      body = await expectProblem(
        await post(
          app,
          '/api/v3/connections/detect-databases',
          newConnection({ username: ACL_USER, password: 'wrong' }),
        ),
        422,
      );
      expect(body.detail).to.match(/WRONGPASS/);
    });
  });

  describe('DELETE /api/v3/connections/{connectionId}', function () {
    it('removes an added connection from the list and the saved config, closes its Redis connection', async function () {
      await post(app, '/api/v3/connections', newConnection());
      const before = await clientCount();
      const res = await remove(app, otherConnId);
      expect(res.status).to.equal(204);
      expect(await connectionIds(app)).to.deep.equal([testConnId]);
      expect(savedConnections(app)).to.deep.equal([]);
      await waitFor(async () => (await clientCount()) === before - 1);
    });

    it('removes the connection given at startup', async function () {
      expect((await remove(app, testConnId)).status).to.equal(204);
      expect(await connectionIds(app)).to.deep.equal([]);
    });

    it('answers 404 for an unknown connection', async function () {
      const body = await expectProblem(await remove(app, 'R:unknown:1:0'), 404);
      expect(body.detail).to.equal('No connection R:unknown:1:0');
    });
  });

  describe('with http auth and read-only mode', function () {
    beforeEach(async function () {
      await app.stop();
      app = await startApp({ args: ['--http-auth-username', 'admin', '--http-auth-password', 'pw', '--read-only'] });
    });

    it('requires a session token, adding and removing connections is allowed in read-only mode', async function () {
      await expectProblem(await app.fetch('/api/v3/connections'), 401);
      await expectProblem(await post(app, '/api/v3/connections', newConnection()), 401);
      await expectProblem(await remove(app, testConnId), 401);

      const signIn = await post(app, '/api/v3/auth/signin', { username: 'admin', password: 'pw' });
      const { bearerToken } = await signIn.json();
      const res = await app.fetch('/api/v3/connections', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${bearerToken}` },
        body: JSON.stringify(newConnection()),
      });
      expect(res.status).to.equal(201);
    });
  });
});

describe('connections of REDIS_HOSTS and the command line, kept in memory only (#602)', function () {
  let app;
  const { host, port, db } = redisTestConfig;

  beforeAll(async function () {
    await flushTestDb();
  });

  afterAll(async function () {
    await closeTestRedis();
  });

  afterEach(async function () {
    if (app) await app.stop();
    app = null;
  });

  it('connects the connections of REDIS_HOSTS, writes no config file', async function () {
    app = await startApp({
      connect: false,
      env: { REDIS_HOSTS: `env-a:${host}:${port}:${db},env-b:${host}:${port}:${OTHER_DB}` },
    });
    const res = await app.fetch('/api/v3/connections');
    expect((await res.json()).map((c) => [c.label, c.id])).to.deep.equal([
      ['env-a', testConnId],
      ['env-b', otherConnId],
    ]);
    expect(savedConnections(app)).to.equal(null, 'no file written');
  });

  it('saves a connection added later without the ones of REDIS_HOSTS and the command line', async function () {
    app = await startApp({ env: { REDIS_HOSTS: `env-b:${host}:${port}:${OTHER_DB}:env-secret` } });
    expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
    const third = redisTestConfig.db === 12 ? 11 : 12;
    expect((await post(app, '/api/v3/connections', newConnection({ label: 'third', db: third }))).status).to.equal(201);
    expect(savedConnections(app).map((c) => c.label)).to.deep.equal(['third']);
    expect(fs.readFileSync(path.join(app.configDir, 'local-test.json'), 'utf8')).not.to.contain('env-secret');
  });

  it('removes a copy of the command line connection saved by an older version from the config file', async function () {
    const savedCopy = { label: 'local', host, port, dbIndex: db, password: 'old-secret' };
    const kept = { label: 'kept', host, port, dbIndex: OTHER_DB, password: '' };
    app = await startApp({ configFiles: { 'local-test.json': { connections: [savedCopy, kept] } } });
    await waitFor(async () => JSON.stringify(savedConnections(app)) === JSON.stringify([kept]));
    expect(await connectionIds(app)).to.deep.equal([testConnId, otherConnId]);
  });

  it('exits with an error for an invalid REDIS_HOSTS', async function () {
    await expect(startApp({ connect: false, env: { REDIS_HOSTS: `a:${host}:notaport` } })).rejects.toThrow(
      /REDIS_HOSTS: invalid port "notaport"/,
    );
  });
});

describe('API v3 connection config of new connections', function () {
  const config = (input) => connectionConfig(NewConnection.parse(input));

  it('standalone, with defaults', function () {
    expect(config({ type: 'standalone', host: 'redis' })).to.deep.equal({
      label: undefined,
      username: null,
      password: undefined,
      tls: undefined,
      host: 'redis',
      port: 6379,
      dbIndex: 0,
    });
  });

  it('socket', function () {
    expect(config({ type: 'socket', path: '/run/redis.sock', db: 2, password: 'pw' })).to.include({
      path: '/run/redis.sock',
      dbIndex: 2,
      password: 'pw',
    });
  });

  it('sentinel: sorted sentinels, default group, sentinel TLS', function () {
    expect(
      config({
        type: 'sentinel',
        sentinels: [
          { host: 'Sentinel-B', port: 26379 },
          { host: 'sentinel-a', port: 26380 },
        ],
        sentinelPassword: 'spw',
        sentinelTls: true,
        db: 1,
      }),
    ).to.deep.include({
      sentinels: [
        { host: 'sentinel-a', port: 26380 },
        { host: 'sentinel-b', port: 26379 },
      ],
      sentinelName: 'mymaster',
      sentinelPassword: 'spw',
      sentinelTLS: true,
      dbIndex: 1,
    });
  });

  it('cluster: nodes, no db, TLS validation option', function () {
    const cfg = config({ type: 'cluster', nodes: [{ host: 'node1', port: 7000 }], tls: {}, tlsNoValidation: true });
    expect(cfg).to.deep.include({ clusters: [{ host: 'node1', port: 7000 }], clusterNoTlsValidation: true, tls: {} });
    expect(cfg).to.not.have.property('dbIndex');
  });

  it('TLS: off, on or with custom settings (empty settings left out)', function () {
    expect(config(newConnection({ tls: false })).tls).to.equal(undefined);
    expect(config(newConnection({ tls: true })).tls).to.equal(true);
    expect(config(newConnection({ tls: { ca: 'CA', servername: 'redis.example.com', cert: '' } })).tls).to.deep.equal({
      ca: 'CA',
      servername: 'redis.example.com',
    });
  });
});
