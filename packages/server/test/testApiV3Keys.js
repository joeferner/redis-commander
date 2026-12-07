// API v3 integration tests of the KeysController: key tree, search, info, create, rename, TTL, delete; binary-safe key
// names (base64) and glob characters in prefixes

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { groupKeyTreeLevel } from '../build/lib/services/keyBytes.js';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;

/** expects a Problem Details response, returns its body */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  return res.json();
}

describe('API v3 keys', function () {
  let app;
  let redis;
  let hasJsonModule;

  const query = (params) => new URLSearchParams({ connectionId, ...params }).toString();
  const get = (path, params) => app.fetch(`${path}?${query(params)}`);
  const send = (method, path, body) =>
    app.fetch(path, {
      method,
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

  describe('GET /api/v3/keys/tree', function () {
    beforeEach(async function () {
      await redis.set('tree:a', '1');
      await redis.set('tree:b:c', '1');
      await redis.set('tree:b:d', '1');
      await redis.rpush('tree:list', 'x', 'y');
      await redis.set('other', '1');
    });

    it('returns the top level: folders with their number of keys, keys with their type', async function () {
      const res = await get('/api/v3/keys/tree', {});
      expect(res.status).to.equal(200);
      const { nodes, total } = await res.json();
      expect(nodes).to.deep.include({ name: 'tree:', nameEncoding: 'utf8', folder: true, count: 4 });
      expect(nodes).to.deep.include({ name: 'other', nameEncoding: 'utf8', folder: false, count: 0, type: 'string' });
      expect(total).to.equal(nodes.length);
    });

    it('returns a level by its prefix, sorted by bytes, with the size of lists', async function () {
      const { nodes, total } = await (await get('/api/v3/keys/tree', { prefix: 'tree:' })).json();
      expect(total).to.equal(3);
      expect(nodes).to.deep.equal([
        { name: 'a', nameEncoding: 'utf8', folder: false, count: 0, type: 'string' },
        { name: 'b:', nameEncoding: 'utf8', folder: true, count: 2 },
        { name: 'list', nameEncoding: 'utf8', folder: false, count: 0, type: 'list', size: 2 },
      ]);
    });

    it('pages the level', async function () {
      const { nodes, total } = await (
        await get('/api/v3/keys/tree', { prefix: 'tree:', offset: '1', limit: '1' })
      ).json();
      expect(total).to.equal(3);
      expect(nodes.map((n) => n.name)).to.deep.equal(['b:']);
    });

    it('matches glob characters of the prefix literally', async function () {
      await redis.set('g*:x', '1');
      await redis.set('gA:y', '1');
      const { nodes } = await (await get('/api/v3/keys/tree', { prefix: 'g*:' })).json();
      expect(nodes.map((n) => n.name)).to.deep.equal(['x']);
    });

    it('returns binary key names as base64, and takes a base64 prefix', async function () {
      const binary = Buffer.from([0xff, 0x00, 0x3a, 0x01]); // "\xff\x00:\x01"
      await redis.set(Buffer.concat([Buffer.from('bin:'), binary]), '1');
      let { nodes } = await (await get('/api/v3/keys/tree', { prefix: 'bin:' })).json();
      expect(nodes).to.deep.equal([
        { name: Buffer.from([0xff, 0x00, 0x3a]).toString('base64'), nameEncoding: 'base64', folder: true, count: 1 },
      ]);
      const prefix = Buffer.concat([Buffer.from('bin:'), Buffer.from([0xff, 0x00, 0x3a])]).toString('base64');
      ({ nodes } = await (await get('/api/v3/keys/tree', { prefix, prefixEncoding: 'base64' })).json());
      expect(nodes).to.deep.equal([
        // a control character is valid UTF-8
        { name: '\u0001', nameEncoding: 'utf8', folder: false, count: 0, type: 'string' },
      ]);
    });

    it('uses KEYS instead of SCAN with --no-use-scan', async function () {
      const keysApp = await startApp({ args: ['--no-use-scan'] });
      try {
        const res = await keysApp.fetch(`/api/v3/keys/tree?${query({ prefix: 'tree:' })}`);
        expect((await res.json()).total).to.equal(3);
        expect(keysApp.log()).to.not.include('Using scan instead of keys');
      } finally {
        await keysApp.stop();
      }
    });

    it('validates the query: 400, 404 for an unknown connection', async function () {
      await expectProblem(await get('/api/v3/keys/tree', { limit: '0' }), 400);
      await expectProblem(await get('/api/v3/keys/tree', { prefix: '%%', prefixEncoding: 'base64' }), 400);
      const res = await app.fetch('/api/v3/keys/tree?connectionId=R%3Aunknown%3A1%3A0');
      expect((await expectProblem(res, 404)).detail).to.equal('No connection R:unknown:1:0');
    });
  });

  describe('GET /api/v3/keys/search', function () {
    it('returns the keys matching the pattern up to the limit', async function () {
      await redis.mset('user:1', 'a', 'user:2', 'b', 'user:3', 'c', 'other', 'd');
      let body = await (await get('/api/v3/keys/search', { pattern: 'user:*' })).json();
      expect(body.truncated).to.equal(false);
      expect(body.keys.map((k) => k.key).sort()).to.deep.equal(['user:1', 'user:2', 'user:3']);
      body = await (await get('/api/v3/keys/search', { pattern: 'user:*', limit: '2' })).json();
      expect(body).to.include({ truncated: true });
      expect(body.keys).to.have.length(2);
    });

    it('returns binary key names as base64', async function () {
      await redis.set(Buffer.from([0x6b, 0xff]), '1');
      const body = await (await get('/api/v3/keys/search', { pattern: 'k*' })).json();
      expect(body.keys).to.deep.equal([{ key: Buffer.from([0x6b, 0xff]).toString('base64'), keyEncoding: 'base64' }]);
    });
  });

  describe('GET /api/v3/keys/info', function () {
    it('returns type, TTL and size', async function () {
      await redis.set('s', 'v', 'EX', 100);
      await redis.hset('h', 'a', '1', 'b', '2');
      const s = await (await get('/api/v3/keys/info', { key: 's' })).json();
      expect(s).to.include({ key: 's', keyEncoding: 'utf8', type: 'string' });
      expect(s.ttl).to.be.within(90, 100);
      expect(s).to.not.have.property('size');
      expect(await (await get('/api/v3/keys/info', { key: 'h' })).json()).to.deep.equal({
        key: 'h',
        keyEncoding: 'utf8',
        type: 'hash',
        ttl: -1,
        size: 2,
      });
    });

    it('answers 404 for a missing key', async function () {
      expect((await expectProblem(await get('/api/v3/keys/info', { key: 'missing' }), 404)).detail).to.equal(
        'No such key',
      );
    });
  });

  describe('POST /api/v3/keys', function () {
    it('creates keys of all core types', async function () {
      const create = async (key, value, extra = {}) => {
        const res = await send('POST', '/api/v3/keys', { key, value, ...extra });
        expect(res.status, key).to.equal(201);
        return res.json();
      };
      const s = await create('s', { type: 'string', value: 'text' }, { ttl: 100 });
      expect(s).to.include({ key: 's', type: 'string' });
      expect(s.ttl).to.be.within(90, 100);
      expect(await redis.get('s')).to.equal('text');

      expect(await create('l', { type: 'list', items: [{ value: 'a' }, { value: 'b' }] })).to.include({ size: 2 });
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['a', 'b']);

      await create('set', { type: 'set', members: [{ member: 'a' }, { member: 'b' }] });
      expect((await redis.smembers('set')).sort()).to.deep.equal(['a', 'b']);

      await create('z', {
        type: 'zset',
        members: [
          { member: 'a', score: '1.5' },
          { member: 'b', score: '-inf' },
        ],
      });
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['b', '-inf', 'a', '1.5']);

      await create('h', { type: 'hash', fields: [{ field: 'f', value: 'v' }] });
      expect(await redis.hgetall('h')).to.deep.equal({ f: 'v' });

      await create('x', { type: 'stream', id: '5-1', fields: [{ name: 'n', value: 'v' }] });
      expect(await redis.xrange('x', '-', '+')).to.deep.equal([['5-1', ['n', 'v']]]);
    });

    it('creates a JSON document', async function (ctx) {
      if (!hasJsonModule) ctx.skip();
      const res = await send('POST', '/api/v3/keys', { key: 'j', value: { type: 'ReJSON-RL', value: { a: [1, 2] } } });
      expect(res.status).to.equal(201);
      expect(JSON.parse(await redis.call('JSON.GET', 'j'))).to.deep.equal({ a: [1, 2] });
    });

    it('takes binary key names and values as base64', async function () {
      const key = Buffer.from([0x00, 0xff]);
      const value = Buffer.from([0xfe, 0x01]);
      const res = await send('POST', '/api/v3/keys', {
        key: key.toString('base64'),
        keyEncoding: 'base64',
        value: { type: 'string', value: value.toString('base64'), valueEncoding: 'base64' },
      });
      expect(res.status).to.equal(201);
      expect(await res.json()).to.include({ key: key.toString('base64'), keyEncoding: 'base64' });
      expect((await redis.getBuffer(key)).equals(value)).to.equal(true);
    });

    it('answers 409 if the key exists, it is not changed', async function () {
      await redis.set('s', 'old');
      for (const value of [
        { type: 'string', value: 'new' },
        { type: 'list', items: [{ value: 'new' }] },
      ]) {
        await expectProblem(await send('POST', '/api/v3/keys', { key: 's', value }), 409);
      }
      expect(await redis.get('s')).to.equal('old');
    });

    it('answers 422 for invalid values, also those Redis refuses', async function () {
      for (const [name, value] of [
        ['empty list', { type: 'list', items: [] }],
        ['invalid score', { type: 'zset', members: [{ member: 'a', score: 'abc' }] }],
        ['invalid base64', { type: 'string', value: '%%', valueEncoding: 'base64' }],
        ['unknown type', { type: 'other' }],
      ]) {
        const res = await send('POST', '/api/v3/keys', { key: 'k', value });
        expect(res.status, name).to.equal(422);
      }
      const body = await expectProblem(
        await send('POST', '/api/v3/keys', {
          key: 'x',
          value: { type: 'stream', id: '0-0', fields: [{ name: 'n', value: 'v' }] },
        }),
        422,
      );
      expect(body.detail).to.match(/^ERR .*ID/);
      expect(await redis.exists('k', 'x')).to.equal(0);
    });
  });

  describe('POST /api/v3/keys/rename', function () {
    it('renames a key, 404 if missing, 409 if the new name exists unless overwrite is set', async function () {
      await redis.set('a', '1');
      await redis.set('b', '2');
      expect((await send('POST', '/api/v3/keys/rename', { key: 'a', newKey: 'c' })).status).to.equal(204);
      expect(await redis.get('c')).to.equal('1');
      await expectProblem(await send('POST', '/api/v3/keys/rename', { key: 'a', newKey: 'd' }), 404);
      await expectProblem(await send('POST', '/api/v3/keys/rename', { key: 'c', newKey: 'b' }), 409);
      expect(await redis.get('b')).to.equal('2');
      expect((await send('POST', '/api/v3/keys/rename', { key: 'c', newKey: 'b', overwrite: true })).status).to.equal(
        204,
      );
      expect(await redis.get('b')).to.equal('1');
    });
  });

  describe('PUT /api/v3/keys/ttl', function () {
    it('sets and removes the time to live, 404 for a missing key', async function () {
      await redis.set('a', '1');
      expect((await send('PUT', '/api/v3/keys/ttl', { key: 'a', ttl: 50 })).status).to.equal(204);
      expect(await redis.ttl('a')).to.be.within(40, 50);
      expect((await send('PUT', '/api/v3/keys/ttl', { key: 'a', ttl: null })).status).to.equal(204);
      expect(await redis.ttl('a')).to.equal(-1);
      // removing the expiry of a key without one is no error
      expect((await send('PUT', '/api/v3/keys/ttl', { key: 'a', ttl: null })).status).to.equal(204);
      await expectProblem(await send('PUT', '/api/v3/keys/ttl', { key: 'missing', ttl: 10 }), 404);
      await expectProblem(await send('PUT', '/api/v3/keys/ttl', { key: 'missing', ttl: null }), 404);
      await expectProblem(await send('PUT', '/api/v3/keys/ttl', { key: 'a', ttl: 0 }), 422);
    });
  });

  describe('DELETE /api/v3/keys', function () {
    it('deletes a key, 404 if missing', async function () {
      await redis.set('a', '1');
      const del = (key) => app.fetch(`/api/v3/keys?${query({ key })}`, { method: 'DELETE' });
      expect((await del('a')).status).to.equal(204);
      expect(await redis.exists('a')).to.equal(0);
      await expectProblem(await del('a'), 404);
    });
  });

  describe('POST /api/v3/keys/delete-prefix', function () {
    it('deletes the keys starting with the prefix, glob characters match literally', async function () {
      await redis.mset('p:1', 'a', 'p:2', 'b', 'p*:3', 'c', 'q', 'd');
      let res = await send('POST', '/api/v3/keys/delete-prefix', { prefix: 'p*' });
      expect(await res.json()).to.deep.equal({ deleted: 1 });
      res = await send('POST', '/api/v3/keys/delete-prefix', { prefix: 'p:' });
      expect(await res.json()).to.deep.equal({ deleted: 2 });
      expect(await redis.exists('q')).to.equal(1);
    });

    it('refuses an empty prefix', async function () {
      await redis.set('a', '1');
      await expectProblem(await send('POST', '/api/v3/keys/delete-prefix', { prefix: '' }), 422);
      expect(await redis.exists('a')).to.equal(1);
    });
  });

  it('documents the query parameters of the operations reading or deleting a key', async function () {
    const doc = await (await app.fetch('/api/v3/openapi.json')).json();
    const params = (path, method) => doc.paths[path][method].parameters.map((p) => `${p.in}:${p.name}`);
    for (const [path, method] of [
      ['/api/v3/keys/info', 'get'],
      ['/api/v3/keys', 'delete'],
    ]) {
      expect(params(path, method)).to.deep.equal(['query:connectionId', 'query:key', 'query:keyEncoding']);
    }
    expect(params('/api/v3/keys/tree', 'get')).to.include.members(['query:prefix', 'query:offset', 'query:limit']);
  });

  describe('read-only mode', function () {
    let readOnlyApp;

    beforeAll(async function () {
      readOnlyApp = await startApp({ args: ['--read-only'] });
    });

    afterAll(async function () {
      if (readOnlyApp) await readOnlyApp.stop();
    });

    it('rejects the operations changing data with 403, reading is allowed', async function () {
      await redis.set('a', '1');
      const body = (b) => ({
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ connectionId, ...b }),
      });
      for (const [method, path, b] of [
        ['POST', '/api/v3/keys', { key: 'n', value: { type: 'string', value: 'v' } }],
        ['POST', '/api/v3/keys/rename', { key: 'a', newKey: 'b' }],
        ['PUT', '/api/v3/keys/ttl', { key: 'a', ttl: 10 }],
        ['POST', '/api/v3/keys/delete-prefix', { prefix: 'a' }],
      ]) {
        await expectProblem(await readOnlyApp.fetch(path, { method, ...body(b) }), 403);
      }
      await expectProblem(await readOnlyApp.fetch(`/api/v3/keys?${query({ key: 'a' })}`, { method: 'DELETE' }), 403);
      expect(await redis.get('a')).to.equal('1');
      expect((await readOnlyApp.fetch(`/api/v3/keys/info?${query({ key: 'a' })}`)).status).to.equal(200);
      expect((await readOnlyApp.fetch(`/api/v3/keys/tree?${query({})}`)).status).to.equal(200);
    });
  });
});

describe('API v3 key tree grouping', function () {
  const b = (s) => Buffer.from(s);
  const names = (entries) => entries.map((e) => `${e.name.toString()}${e.folder ? `(${e.count})` : ''}`);

  it('groups by the next part after the prefix, keys and folders of the same name are separate', function () {
    const keys = ['a', 'a:b', 'a:c:d', 'b'].map(b);
    expect(names(groupKeyTreeLevel(keys, b(''), b(':')))).to.deep.equal(['a', 'a:(2)', 'b']);
    expect(names(groupKeyTreeLevel(keys, b('a:'), b(':')))).to.deep.equal(['b', 'c:(1)']);
  });

  it('keeps a leading folding char at the top level, empty parts below', function () {
    const keys = [':lead:x', 'main::sub'].map(b);
    expect(names(groupKeyTreeLevel(keys, b(''), b(':')))).to.deep.equal([':lead:(1)', 'main:(1)']);
    expect(names(groupKeyTreeLevel(keys, b('main:'), b(':')))).to.deep.equal([':(1)']);
  });

  it('supports multi-byte folding chars', function () {
    expect(names(groupKeyTreeLevel(['a→b', 'a→c', 'd'].map(b), b(''), b('→')))).to.deep.equal(['a→(2)', 'd']);
  });
});
