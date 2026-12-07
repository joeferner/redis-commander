// API v3 integration tests of the ListController, the SetController and the ZSetController: read in parts, add,
// replace and remove elements, binary values (base64), type checks, read-only mode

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

describe('API v3 list, set and sorted set values', function () {
  let app;
  let redis;

  const query = (params) => new URLSearchParams({ connectionId, ...params });
  const get = async (path, params) => {
    const res = await app.fetch(`${path}?${query(params)}`);
    expect(res.status, `status of GET ${path}`).to.equal(200);
    return res.json();
  };
  const send = (method, path, body, target = app) =>
    target.fetch(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId, ...body }),
    });
  const del = (path, params, target = app) => target.fetch(`${path}?${query(params)}`, { method: 'DELETE' });

  beforeAll(async function () {
    redis = await getTestRedis();
    app = await startApp();
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(async function () {
    await flushTestDb();
  });

  describe('lists', function () {
    it('returns a part of the list by index with the length of the whole list', async function () {
      await redis.rpush('l', 'a', 'b', 'c', 'd');
      expect(await get('/api/v3/lists', { key: 'l', start: '1', count: '2' })).to.deep.equal({
        type: 'list',
        start: 1,
        items: [
          { value: 'b', valueEncoding: 'utf8' },
          { value: 'c', valueEncoding: 'utf8' },
        ],
        length: 4,
      });
      expect((await get('/api/v3/lists', { key: 'l', start: '10' })).items).to.deep.equal([]);
    });

    it('returns binary elements as base64', async function () {
      await redis.rpush(Buffer.from([0xff]), Buffer.from([0xc3]));
      const list = await get('/api/v3/lists', { key: '/w==', keyEncoding: 'base64' });
      expect(list.items).to.deep.equal([{ value: 'ww==', valueEncoding: 'base64' }]);
    });

    it('adds elements at the head and the tail', async function () {
      await redis.rpush('l', 'b');
      expect((await send('POST', '/api/v3/lists/items', { key: 'l', value: 'c' })).status).to.equal(204);
      await send('POST', '/api/v3/lists/items', { key: 'l', value: 'YQ==', valueEncoding: 'base64', position: 'head' });
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['a', 'b', 'c']);
    });

    it('replaces the element at an index, negative from the end', async function () {
      await redis.rpush('l', 'a', 'b', 'c');
      expect((await send('PUT', '/api/v3/lists/items', { key: 'l', index: 1, value: 'B' })).status).to.equal(204);
      await send('PUT', '/api/v3/lists/items', { key: 'l', index: -1, value: 'C' });
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['a', 'B', 'C']);
      const res = await send('PUT', '/api/v3/lists/items', { key: 'l', index: 3, value: 'x' });
      expect((await expectProblem(res, 404)).detail).to.equal('No element at this index');
    });

    it('removes only the element at the index, equal elements are kept', async function () {
      await redis.rpush('l', 'x', 'y', 'x', 'x');
      expect((await del('/api/v3/lists/items', { key: 'l', index: '2' })).status).to.equal(204);
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['x', 'y', 'x']);
      await del('/api/v3/lists/items', { key: 'l', index: '-1' });
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['x', 'y']);
      await expectProblem(await del('/api/v3/lists/items', { key: 'l', index: '5' }), 404);
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['x', 'y']);
    });

    it('does not create keys or change keys of other types', async function () {
      await redis.set('s', 'text');
      await expectProblem(await send('POST', '/api/v3/lists/items', { key: 'missing', value: 'a' }), 404);
      await expectProblem(await send('POST', '/api/v3/lists/items', { key: 's', value: 'a' }), 409);
      await expectProblem(await app.fetch(`/api/v3/lists?${query({ key: 's' })}`), 409);
      expect(await redis.exists('missing')).to.equal(0);
      expect(await redis.get('s')).to.equal('text');
    });

    it('validates the paging: 400', async function () {
      await redis.rpush('l', 'a');
      await expectProblem(await app.fetch(`/api/v3/lists?${query({ key: 'l', start: '-1' })}`), 400);
      await expectProblem(await app.fetch(`/api/v3/lists?${query({ key: 'l', count: '0' })}`), 400);
    });
  });

  describe('sets', function () {
    it('returns all members in parts by cursor', async function () {
      const members = Array.from({ length: 300 }, (_, i) => `m${i}`);
      await redis.sadd('s', ...members);
      const seen = new Set();
      let cursor = '0';
      do {
        const part = await get('/api/v3/sets', { key: 's', cursor, count: '50' });
        expect(part.type).to.equal('set');
        expect(part.length).to.equal(300);
        for (const m of part.members) seen.add(m.member);
        cursor = part.cursor;
      } while (cursor !== '0');
      expect([...seen].sort()).to.deep.equal([...members].sort());
    });

    it('returns binary members as base64', async function () {
      await redis.sadd('s', Buffer.from([0xfe]));
      expect((await get('/api/v3/sets', { key: 's' })).members).to.deep.equal([
        { member: '/g==', memberEncoding: 'base64' },
      ]);
    });

    it('adds members, 409 for an existing one', async function () {
      await redis.sadd('s', 'a');
      expect((await send('POST', '/api/v3/sets/members', { key: 's', member: 'b' })).status).to.equal(204);
      await expectProblem(await send('POST', '/api/v3/sets/members', { key: 's', member: 'a' }), 409);
      expect((await redis.smembers('s')).sort()).to.deep.equal(['a', 'b']);
    });

    it('replaces members', async function () {
      await redis.sadd('s', 'a', 'b');
      expect((await send('PUT', '/api/v3/sets/members', { key: 's', member: 'a', newMember: 'c' })).status).to.equal(
        204,
      );
      expect((await redis.smembers('s')).sort()).to.deep.equal(['b', 'c']);
      // the same member: nothing changes
      expect((await send('PUT', '/api/v3/sets/members', { key: 's', member: 'b', newMember: 'b' })).status).to.equal(
        204,
      );
      await expectProblem(await send('PUT', '/api/v3/sets/members', { key: 's', member: 'x', newMember: 'y' }), 404);
      const res = await send('PUT', '/api/v3/sets/members', { key: 's', member: 'b', newMember: 'c' });
      expect((await expectProblem(res, 409)).detail).to.equal('The new member exists');
      expect((await redis.smembers('s')).sort()).to.deep.equal(['b', 'c']);
    });

    it('removes members, binary ones as base64', async function () {
      await redis.sadd('s', 'a', Buffer.from([0xfe]));
      expect(
        (await del('/api/v3/sets/members', { key: 's', member: '/g==', memberEncoding: 'base64' })).status,
      ).to.equal(204);
      expect(await redis.smembers('s')).to.deep.equal(['a']);
      await expectProblem(await del('/api/v3/sets/members', { key: 's', member: 'x' }), 404);
    });

    it('answers 404 for a missing key, 409 for another type', async function () {
      await redis.rpush('l', 'a');
      await expectProblem(await app.fetch(`/api/v3/sets?${query({ key: 'missing' })}`), 404);
      await expectProblem(await send('POST', '/api/v3/sets/members', { key: 'missing', member: 'a' }), 404);
      await expectProblem(await send('POST', '/api/v3/sets/members', { key: 'l', member: 'a' }), 409);
      expect(await redis.exists('missing')).to.equal(0);
    });
  });

  describe('sorted sets', function () {
    it('returns a part by index, highest score first, scores as Redis returns them', async function () {
      await redis.zadd('z', 1, 'a', 2.5, 'b', 'inf', 'c', -3, 'd');
      expect(await get('/api/v3/zsets', { key: 'z', start: '1', count: '2' })).to.deep.equal({
        type: 'zset',
        start: 1,
        members: [
          { member: 'b', memberEncoding: 'utf8', score: '2.5' },
          { member: 'a', memberEncoding: 'utf8', score: '1' },
        ],
        length: 4,
      });
      expect((await get('/api/v3/zsets', { key: 'z', count: '1' })).members[0].score).to.equal('inf');
    });

    it('adds members, 409 for an existing one (its score is kept)', async function () {
      await redis.zadd('z', 1, 'a');
      expect((await send('POST', '/api/v3/zsets/members', { key: 'z', member: 'b', score: '-inf' })).status).to.equal(
        204,
      );
      await expectProblem(await send('POST', '/api/v3/zsets/members', { key: 'z', member: 'a', score: '5' }), 409);
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['b', '-inf', 'a', '1']);
    });

    it('changes the score and the member', async function () {
      await redis.zadd('z', 1, 'a', 2, 'b');
      expect((await send('PUT', '/api/v3/zsets/members', { key: 'z', member: 'a', score: '3' })).status).to.equal(204);
      expect(await redis.zscore('z', 'a')).to.equal('3');
      await send('PUT', '/api/v3/zsets/members', { key: 'z', member: 'a', newMember: 'c', score: '4' });
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['b', '2', 'c', '4']);
      await expectProblem(await send('PUT', '/api/v3/zsets/members', { key: 'z', member: 'x', score: '1' }), 404);
      const res = await send('PUT', '/api/v3/zsets/members', { key: 'z', member: 'b', newMember: 'c', score: '1' });
      expect((await expectProblem(res, 409)).detail).to.equal('The new member exists');
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['b', '2', 'c', '4']);
    });

    it('validates scores', async function () {
      await redis.zadd('z', 1, 'a');
      await expectProblem(await send('POST', '/api/v3/zsets/members', { key: 'z', member: 'b', score: 'abc' }), 422);
      await expectProblem(await send('PUT', '/api/v3/zsets/members', { key: 'z', member: 'a', score: 'nan' }), 422);
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['a', '1']);
    });

    it('removes members', async function () {
      await redis.zadd('z', 1, 'a', 2, Buffer.from([0xfe]));
      expect(
        (await del('/api/v3/zsets/members', { key: 'z', member: '/g==', memberEncoding: 'base64' })).status,
      ).to.equal(204);
      expect(await redis.zrange('z', 0, -1)).to.deep.equal(['a']);
      await expectProblem(await del('/api/v3/zsets/members', { key: 'z', member: 'x' }), 404);
    });

    it('answers 404 for a missing key, 409 for another type', async function () {
      await redis.sadd('s', 'a');
      await expectProblem(await app.fetch(`/api/v3/zsets?${query({ key: 'missing' })}`), 404);
      await expectProblem(await app.fetch(`/api/v3/zsets?${query({ key: 's' })}`), 409);
      await expectProblem(
        await send('POST', '/api/v3/zsets/members', { key: 'missing', member: 'a', score: '1' }),
        404,
      );
      expect(await redis.exists('missing')).to.equal(0);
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

    it('rejects changes with 403, reading is allowed', async function () {
      await redis.rpush('l', 'a');
      await redis.sadd('s', 'a');
      await redis.zadd('z', 1, 'a');
      const writes = [
        send('POST', '/api/v3/lists/items', { key: 'l', value: 'b' }, readOnlyApp),
        send('PUT', '/api/v3/lists/items', { key: 'l', index: 0, value: 'b' }, readOnlyApp),
        del('/api/v3/lists/items', { key: 'l', index: '0' }, readOnlyApp),
        send('POST', '/api/v3/sets/members', { key: 's', member: 'b' }, readOnlyApp),
        send('PUT', '/api/v3/sets/members', { key: 's', member: 'a', newMember: 'b' }, readOnlyApp),
        del('/api/v3/sets/members', { key: 's', member: 'a' }, readOnlyApp),
        send('POST', '/api/v3/zsets/members', { key: 'z', member: 'b', score: '1' }, readOnlyApp),
        send('PUT', '/api/v3/zsets/members', { key: 'z', member: 'a', score: '2' }, readOnlyApp),
        del('/api/v3/zsets/members', { key: 'z', member: 'a' }, readOnlyApp),
      ];
      for (const res of await Promise.all(writes)) await expectProblem(res, 403);
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['a']);
      expect(await redis.smembers('s')).to.deep.equal(['a']);
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['a', '1']);
      for (const path of ['/api/v3/lists', '/api/v3/sets', '/api/v3/zsets']) {
        const key = path.endsWith('lists') ? 'l' : path.endsWith('zsets') ? 'z' : 's';
        expect((await readOnlyApp.fetch(`${path}?${query({ key })}`)).status).to.equal(200);
      }
    });
  });
});
