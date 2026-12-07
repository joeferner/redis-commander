// API v3 integration tests of the StringController and the ReJsonController: read and replace values, binary values
// (base64), type checks, TTL kept, read-only mode

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;

/** expects a Problem Details response, returns its body */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  return res.json();
}

describe('API v3 string and JSON values', function () {
  let app;
  let redis;
  let hasJsonModule;

  const get = (path, params) => app.fetch(`${path}?${new URLSearchParams({ connectionId, ...params })}`);
  const put = (path, body, target = app) =>
    target.fetch(path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId, ...body }),
    });

  beforeAll(async function () {
    redis = await getTestRedis();
    app = await startApp();
    hasJsonModule = (await redis.call('JSON.SET', '__json_probe__', '.', '1').catch(() => null)) === 'OK';
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(async function () {
    await flushTestDb();
  });

  describe('GET /api/v3/strings', function () {
    it('returns the value, UTF-8 as text', async function () {
      await redis.set('s', 'héllo');
      const res = await get('/api/v3/strings', { key: 's' });
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({ type: 'string', value: 'héllo', valueEncoding: 'utf8' });
    });

    it('returns binary values and takes binary key names as base64', async function () {
      const key = Buffer.from([0xff, 0x01]);
      await redis.set(key, Buffer.from([0x00, 0xc3]));
      const res = await get('/api/v3/strings', { key: key.toString('base64'), keyEncoding: 'base64' });
      expect(await res.json()).to.deep.equal({
        type: 'string',
        value: Buffer.from([0x00, 0xc3]).toString('base64'),
        valueEncoding: 'base64',
      });
    });

    it('answers 404 for a missing key, 409 for another type', async function () {
      await redis.rpush('l', 'a');
      expect((await expectProblem(await get('/api/v3/strings', { key: 'missing' }), 404)).detail).to.equal(
        'No such key',
      );
      expect((await expectProblem(await get('/api/v3/strings', { key: 'l' }), 409)).detail).to.equal(
        'The key is of type list, not string',
      );
    });
  });

  describe('PUT /api/v3/strings', function () {
    it('replaces the value and keeps the time to live', async function () {
      await redis.set('s', 'old', 'EX', 100);
      expect((await put('/api/v3/strings', { key: 's', value: 'new' })).status).to.equal(204);
      expect(await redis.get('s')).to.equal('new');
      expect(await redis.ttl('s')).to.be.within(90, 100);
    });

    it('takes binary values as base64', async function () {
      await redis.set('s', 'old');
      const value = Buffer.from([0xfe, 0x00, 0x41]);
      await put('/api/v3/strings', { key: 's', value: value.toString('base64'), valueEncoding: 'base64' });
      expect((await redis.getBuffer('s')).equals(value)).to.equal(true);
    });

    it('does not create keys or replace keys of other types', async function () {
      await redis.hset('h', 'f', 'v');
      await expectProblem(await put('/api/v3/strings', { key: 'missing', value: 'x' }), 404);
      await expectProblem(await put('/api/v3/strings', { key: 'h', value: 'x' }), 409);
      expect(await redis.exists('missing')).to.equal(0);
      expect(await redis.hgetall('h')).to.deep.equal({ f: 'v' });
    });

    it('validates the request', async function () {
      await redis.set('s', 'old');
      await expectProblem(await put('/api/v3/strings', { key: 's' }), 422);
      await expectProblem(await put('/api/v3/strings', { key: 's', value: '%%', valueEncoding: 'base64' }), 422);
      expect(await redis.get('s')).to.equal('old');
    });
  });

  describe('JSON (RedisJSON)', function () {
    beforeEach(function (ctx) {
      if (!hasJsonModule) ctx.skip();
    });

    it('returns the document', async function () {
      await redis.call('JSON.SET', 'j', '$', '{"a":[1,2.5,"x"],"b":{"c":null,"d":true}}');
      const res = await get('/api/v3/json', { key: 'j' });
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({
        type: 'ReJSON-RL',
        value: { a: [1, 2.5, 'x'], b: { c: null, d: true } },
      });
    });

    it('replaces the document, keeps the time to live', async function () {
      await redis.call('JSON.SET', 'j', '$', '{"a":1}');
      await redis.expire('j', 100);
      expect((await put('/api/v3/json', { key: 'j', value: ['new', { x: 1 }] })).status).to.equal(204);
      expect(JSON.parse(await redis.call('JSON.GET', 'j'))).to.deep.equal(['new', { x: 1 }]);
      expect(await redis.ttl('j')).to.be.within(90, 100);
    });

    it('answers 404 for a missing key, 409 for another type', async function () {
      await redis.set('s', 'text');
      await expectProblem(await get('/api/v3/json', { key: 'missing' }), 404);
      await expectProblem(await get('/api/v3/json', { key: 's' }), 409);
      await expectProblem(await put('/api/v3/json', { key: 'missing', value: 1 }), 404);
      await expectProblem(await put('/api/v3/json', { key: 's', value: 1 }), 409);
      expect(await redis.get('s')).to.equal('text');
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

    it('rejects replacing values with 403, reading is allowed', async function () {
      await redis.set('s', 'old');
      await expectProblem(await put('/api/v3/strings', { key: 's', value: 'new' }, readOnlyApp), 403);
      await expectProblem(await put('/api/v3/json', { key: 's', value: 1 }, readOnlyApp), 403);
      expect(await redis.get('s')).to.equal('old');
      const res = await readOnlyApp.fetch(`/api/v3/strings?${new URLSearchParams({ connectionId, key: 's' })}`);
      expect(res.status).to.equal(200);
    });
  });
});
