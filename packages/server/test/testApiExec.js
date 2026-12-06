// API integration tests: POST /exec (web CLI)

import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

const TIMEOUT_MS = 5000;

describe('api: exec (web CLI)', function () {
  let app;
  let connId;
  let redis;

  async function getConnId(targetApp) {
    const body = await (await targetApp.fetch('/connections')).json();
    return encodeURIComponent(body.connections[0].conId);
  }

  /** run a command, returns [status, body] */
  async function exec(cmd, { targetApp = app, json = true, api = 'apiv2' } = {}) {
    const id = targetApp === app ? connId : await getConnId(targetApp);
    const res = await targetApp.fetch(`/${api}/exec/${id}`, {
      method: 'POST',
      headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
      body: json ? JSON.stringify(cmd === undefined ? {} : { cmd }) : new URLSearchParams({ cmd }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return [res.status, await res.json()];
  }

  /** run a command and return the "data" of the answer, expects status 200 */
  async function data(cmd, options) {
    const [status, body] = await exec(cmd, options);
    expect(status, `status of "${cmd}"`).to.equal(200);
    return body.data;
  }

  beforeAll(async function () {
    await flushTestDb();
    redis = await getTestRedis();
    app = await startApp();
    connId = await getConnId(app);
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(flushTestDb);

  describe('commands and results', function () {
    it('runs a write command and returns its reply', async function () {
      expect(await data('SET greeting hello')).to.equal('OK');
      expect(await redis.get('greeting')).to.equal('hello');
    });

    it('returns strings, null, integers and arrays as JSON', async function () {
      await redis.set('str', 'v');
      await redis.rpush('list', 'a', 'b');
      expect(await data('GET str')).to.equal('v');
      expect(await data('GET missing')).to.equal(null);
      expect(await data('INCR counter')).to.equal(1);
      expect(await data('LRANGE list 0 -1')).to.deep.equal(['a', 'b']);
      expect(await data('LRANGE missing 0 -1')).to.deep.equal([]);
    });

    it('returns hgetall as an object (ioredis reply transformation)', async function () {
      await redis.hset('hash', 'f', 'v');
      expect(await data('HGETALL hash')).to.deep.equal({ f: 'v' });
    });

    it('accepts command names in any case', async function () {
      await redis.set('k', 'v');
      expect(await data('get k')).to.equal('v');
      expect(await data('GeT k')).to.equal('v');
    });

    it('accepts form-encoded bodies (used by the UI)', async function () {
      await redis.set('k', 'v');
      expect(await data('GET k', { json: false })).to.equal('v');
    });

    it('is the same in apiv1', async function () {
      await redis.set('k', 'v');
      expect(await data('GET k', { api: 'apiv1' })).to.equal('v');
    });

    it('trims the command and splits arguments at whitespace', async function () {
      expect(await data('  SET   k   v  ')).to.equal('OK');
      expect(await redis.get('k')).to.equal('v');
    });

    it('keeps spaces inside double quotes and supports backslash escapes', async function () {
      expect(await data('SET k "a b \\"c\\""')).to.equal('OK');
      expect(await redis.get('k')).to.equal('a b "c"');
    });

    it('keeps spaces inside single quotes', async function () {
      expect(await data("SET k 'x y'")).to.equal('OK');
      expect(await redis.get('k')).to.equal('x y');
    });

    it('runs commands on the database of the connection', async function () {
      await data('SET in-test-db 1');
      expect(await redis.get('in-test-db')).to.equal('1');
      const info = await data('CLIENT INFO');
      expect(info).to.include(`db=${redisTestConfig.db}`);
    });
  });

  describe('errors', function () {
    it('returns Redis errors as data with status 200', async function () {
      await redis.set('str', 'v');
      expect(await data('LPUSH str x')).to.match(/^WRONGTYPE/);
      expect(await data('GET')).to.match(/wrong number of arguments/);
    });

    it('returns an error for unknown commands', async function () {
      expect(await data('BOGUS arg')).to.match(/unknown command/);
    });

    it('returns 400 without command', async function () {
      for (const cmd of [undefined, '', '   ']) {
        const [status, body] = await exec(cmd);
        expect(status, JSON.stringify(cmd)).to.equal(400);
        expect(body).to.deep.equal({ data: 'ERROR: Missing command, expected parameter "cmd"' });
      }
    });

    it('refuses MULTI and MONITOR', async function () {
      expect(await data('MULTI')).to.equal('ERROR: Command multi not supported via web cli');
      expect(await data('monitor')).to.equal('ERROR: Command monitor not supported via web cli');
      // connection still usable
      expect(await data('PING')).to.equal('PONG');
    });

    it('returns 404 for an unknown connection', async function () {
      const res = await app.fetch('/apiv2/exec/R%3Aunknown%3A1%3A0', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cmd: 'PING' }),
      });
      expect(res.status).to.equal(404);
    });
  });

  describe('read-only mode', function () {
    let readOnlyApp;

    beforeAll(async function () {
      readOnlyApp = await startApp({ args: ['--read-only'] });
    });

    afterAll(async function () {
      if (readOnlyApp) await readOnlyApp.stop();
    });

    it('runs read commands', async function () {
      await redis.set('k', 'v');
      expect(await data('GET k', { targetApp: readOnlyApp })).to.equal('v');
      expect(await data('DBSIZE', { targetApp: readOnlyApp })).to.equal(2);
    });

    it('refuses write commands', async function () {
      for (const cmd of ['SET k v', 'DEL k', 'FLUSHDB', 'CONFIG SET maxmemory 1']) {
        expect(await data(cmd, { targetApp: readOnlyApp }), cmd).to.equal('ERROR: Command not read-only');
      }
      expect(await redis.exists('k')).to.equal(0);
    });

    it('allows the extra read-only commands of the config (info, select)', async function () {
      expect(await data('INFO server', { targetApp: readOnlyApp })).to.match(/redis_version/);
    });
  });

  // Current behavior, not changed yet: all users share one Redis connection per server, so commands
  // that change or block this connection affect everybody. Each test uses its own app.
  describe('commands changing the shared connection (current behavior)', function () {
    let other;

    beforeEach(async function () {
      other = await startApp();
    });

    afterEach(async function () {
      if (other) await other.stop();
      other = null;
    });

    async function treeKeys(targetApp) {
      const res = await targetApp.fetch(`/apiv2/keystree/${await getConnId(targetApp)}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return [res.status, res.status === 200 ? (await res.json()).data.map((node) => node.keyName) : null];
    }

    it('SELECT switches the database of the whole UI', async function () {
      await redis.set('only-in-test-db', 'x');
      expect((await treeKeys(other))[1]).to.include('only-in-test-db');
      expect(await data(`SELECT ${redisTestConfig.db === 0 ? 1 : 0}`, { targetApp: other })).to.equal('OK');
      expect((await treeKeys(other))[1]).to.not.include('only-in-test-db');
    });

    it('SELECT is allowed in read-only mode', async function () {
      await other.stop();
      other = await startApp({ args: ['--read-only'] });
      expect(await data(`SELECT ${redisTestConfig.db}`, { targetApp: other })).to.equal('OK');
    });

    it('SUBSCRIBE puts the connection into subscriber mode, other commands fail', async function () {
      expect(await data('SUBSCRIBE channel', { targetApp: other })).to.equal(1);
      expect(await data('GET k', { targetApp: other })).to.match(/subscriber mode/);
      expect((await treeKeys(other))[0]).to.equal(500);
    });

    it('QUIT closes the connection', async function () {
      expect(await data('QUIT', { targetApp: other })).to.equal('OK');
      expect(await data('GET k', { targetApp: other })).to.equal('Connection is closed.');
    });

    it('a blocking command blocks the other requests until its timeout', async function () {
      const blocking = exec('BLPOP nothing 1', { targetApp: other });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const start = Date.now();
      await treeKeys(other);
      expect(Date.now() - start).to.be.above(500);
      expect((await blocking)[1].data).to.equal(null);
    });
  });
});
