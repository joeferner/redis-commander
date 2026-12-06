// API integration tests: add, edit, delete members of lists, sets, sorted sets, hashes and streams

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis } from './helpers/redis.js';

const TIMEOUT_MS = 5000;
const TOMBSTONE = 'REDISCOMMANDERTOMBSTONE';

// both url styles of apiv2: REST verbs and the POST aliases used by the UI forms
const STYLES = {
  rest: (base) => ({ add: ['POST', base], edit: ['PUT', base], delete: ['DELETE', base] }),
  alias: (base) => ({
    add: ['POST', `${base}/add`],
    edit: ['POST', `${base}/edit`],
    delete: ['POST', `${base}/delete`],
  }),
};

describe('api: members of lists, sets, sorted sets, hashes, streams', function () {
  let app;
  let connectionId;
  let redis;

  function request(targetApp, method, urlPath, fields, json = false) {
    return targetApp.fetch(urlPath, {
      method,
      headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
      body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /** send a member request for the test connection, expect status 200 and body "ok" */
  async function ok([method, urlPath], fields) {
    const res = await request(app, method, urlPath, { connectionId, ...fields });
    const text = await res.text();
    expect(res.status, `${method} ${urlPath}: ${text}`).to.equal(200);
    expect(text).to.equal('ok');
  }

  async function fails([method, urlPath], fields, status) {
    const res = await request(app, method, urlPath, { connectionId, ...fields });
    expect(res.status, `${method} ${urlPath}`).to.equal(status);
    return res.text();
  }

  beforeAll(async function () {
    await flushTestDb();
    redis = await getTestRedis();
    app = await startApp();
    const body = await (await app.fetch('/connections')).json();
    connectionId = body.connections[0].conId;
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(flushTestDb);

  for (const [style, routes] of Object.entries(STYLES)) {
    describe(`apiv2 ${style === 'rest' ? 'REST verbs' : 'POST aliases'}`, function () {
      describe('list', function () {
        const r = routes('/apiv2/list/value');

        it('adds values at the tail (rpush) and head (lpush)', async function () {
          await redis.rpush('list', 'middle');
          await ok(r.add, { key: 'list', type: 'rpush', value: 'last' });
          await ok(r.add, { key: 'list', type: 'lpush', value: 'first' });
          expect(await redis.lrange('list', 0, -1)).to.deep.equal(['first', 'middle', 'last']);
        });

        it('edits the value at an index', async function () {
          await redis.rpush('list', 'a', 'b', 'c');
          await ok(r.edit, { key: 'list', index: '1', value: 'B' });
          expect(await redis.lrange('list', 0, -1)).to.deep.equal(['a', 'B', 'c']);
        });

        it('deletes only the value at the index, not other equal values', async function () {
          await redis.rpush('list', 'a', 'b', 'a');
          await ok(r.delete, { key: 'list', index: '2' });
          expect(await redis.lrange('list', 0, -1)).to.deep.equal(['a', 'b']);
        });

        it('deletes via edit with the tombstone value (used by the UI)', async function () {
          await redis.rpush('list', 'a', 'b');
          await ok(r.edit, { key: 'list', index: '0', value: TOMBSTONE });
          expect(await redis.lrange('list', 0, -1)).to.deep.equal(['b']);
        });

        it('returns 500 for an index out of range', async function () {
          await redis.rpush('list', 'a');
          expect(await fails(r.edit, { key: 'list', index: '5', value: 'x' }, 500)).to.match(/index out of range/);
        });

        it('returns 500 for an unknown add type', async function () {
          expect(await fails(r.add, { key: 'list', type: 'bogus', value: 'x' }, 500)).to.match(/invalid type/);
        });
      });

      describe('set', function () {
        const r = routes('/apiv2/set/member');

        it('adds a member', async function () {
          await ok(r.add, { key: 'set', value: 'a' });
          expect(await redis.smembers('set')).to.deep.equal(['a']);
        });

        it('replaces a member on edit', async function () {
          await redis.sadd('set', 'old', 'other');
          await ok(r.edit, { key: 'set', oldValue: 'old', value: 'new' });
          expect((await redis.smembers('set')).sort()).to.deep.equal(['new', 'other']);
        });

        it('keeps the member if edited to the same value', async function () {
          await redis.sadd('set', 'same');
          await ok(r.edit, { key: 'set', oldValue: 'same', value: 'same' });
          expect(await redis.smembers('set')).to.deep.equal(['same']);
        });

        it('deletes a member', async function () {
          await redis.sadd('set', 'a', 'b');
          await ok(r.delete, { key: 'set', value: 'a' });
          expect(await redis.smembers('set')).to.deep.equal(['b']);
        });
      });

      describe('sorted set', function () {
        const r = routes('/apiv2/zset/member');

        it('adds a member with a decimal score', async function () {
          await ok(r.add, { key: 'zset', score: '1.5', value: 'a' });
          expect(await redis.zscore('zset', 'a')).to.equal('1.5');
        });

        it('replaces member and score on edit', async function () {
          await redis.zadd('zset', 1, 'old');
          await ok(r.edit, { key: 'zset', oldValue: 'old', value: 'new', score: '5' });
          expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['new', '5']);
        });

        it('changes only the score if the member is unchanged', async function () {
          await redis.zadd('zset', 1, 'same');
          await ok(r.edit, { key: 'zset', oldValue: 'same', value: 'same', score: '9' });
          expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['same', '9']);
        });

        it('keeps the old member if the new score is invalid (deleted it before)', async function () {
          await redis.zadd('zset', 1, 'a');
          expect(await fails(r.edit, { key: 'zset', oldValue: 'a', value: 'b', score: 'abc' }, 500)).to.match(
            /not a valid float/,
          );
          expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['a', '1']);
        });

        it('deletes a member', async function () {
          await redis.zadd('zset', 1, 'a', 2, 'b');
          await ok(r.delete, { key: 'zset', value: 'a' });
          expect(await redis.zrange('zset', 0, -1)).to.deep.equal(['b']);
        });
      });

      describe('hash', function () {
        const r = routes('/apiv2/hash/field');

        it('adds a field', async function () {
          await ok(r.add, { key: 'hash', field: 'f', value: 'v' });
          expect(await redis.hgetall('hash')).to.deep.equal({ f: 'v' });
        });

        it('edits a field value', async function () {
          await redis.hset('hash', 'f', 'old', 'g', 'other');
          await ok(r.edit, { key: 'hash', field: 'f', value: 'new' });
          expect(await redis.hgetall('hash')).to.deep.equal({ f: 'new', g: 'other' });
        });

        it('deletes a field', async function () {
          await redis.hset('hash', 'f', 'v', 'g', 'w');
          await ok(r.delete, { key: 'hash', field: 'f' });
          expect(await redis.hgetall('hash')).to.deep.equal({ g: 'w' });
        });

        it('deletes via edit with the tombstone value (used by the UI)', async function () {
          await redis.hset('hash', 'f', 'v', 'g', 'w');
          await ok(r.edit, { key: 'hash', field: 'g', value: TOMBSTONE });
          expect(await redis.hgetall('hash')).to.deep.equal({ f: 'v' });
        });
      });

      describe('stream', function () {
        const r = routes('/apiv2/xset/member');

        it('adds entries with a given and a generated id', async function () {
          await ok(r.add, { key: 'stream', timestamp: '5-1', field: 'f', value: 'v' });
          await ok(r.add, { key: 'stream', timestamp: '*', field: 'g', value: 'w' });
          expect(await redis.xlen('stream')).to.equal(2);
          expect((await getKey('stream')).items[0]).to.include({ timestamp: '5-1', field: 'f', value: 'v' });
        });

        it('deletes an entry by id', async function () {
          await redis.xadd('stream', '1-1', 'f', 'v');
          await redis.xadd('stream', '2-1', 'g', 'w');
          await ok(r.delete, { key: 'stream', timestamp: '1-1' });
          expect((await getKey('stream')).items.map((item) => item.timestamp)).to.deep.equal(['2-1']);
        });

        it('cannot edit entries (501)', async function () {
          await redis.xadd('stream', '1-1', 'f', 'v');
          expect(await fails(r.edit, { key: 'stream', timestamp: '1-1', field: 'f', value: 'x' }, 501)).to.equal(
            'ERROR: function not implemented',
          );
        });

        it('returns 500 for an id lower than the last one', async function () {
          await redis.xadd('stream', '5-1', 'f', 'v');
          expect(await fails(r.add, { key: 'stream', timestamp: '1-1', field: 'f', value: 'v' }, 500)).to.match(
            /equal or smaller/,
          );
        });
      });
    });
  }

  async function getKey(key) {
    const res = await app.fetch(`/apiv2/key/${encodeURIComponent(connectionId)}/${encodeURIComponent(key)}`);
    return res.json();
  }

  describe('required fields', function () {
    // route and the fields of a valid request, each test leaves out one field
    const cases = [
      ['POST', '/apiv2/list/value', { key: 'list', type: 'rpush', value: 'v' }],
      ['PUT', '/apiv2/list/value', { key: 'list', index: '0', value: 'v' }],
      ['DELETE', '/apiv2/list/value', { key: 'list', index: '0' }],
      ['POST', '/apiv2/set/member', { key: 'set', value: 'v' }],
      ['PUT', '/apiv2/set/member', { key: 'set', oldValue: 'a', value: 'v' }],
      ['DELETE', '/apiv2/set/member', { key: 'set', value: 'a' }],
      ['POST', '/apiv2/zset/member', { key: 'zset', score: '1', value: 'v' }],
      ['PUT', '/apiv2/zset/member', { key: 'zset', score: '1', oldValue: 'a', value: 'v' }],
      ['DELETE', '/apiv2/zset/member', { key: 'zset', value: 'a' }],
      ['POST', '/apiv2/hash/field', { key: 'hash', field: 'f', value: 'v' }],
      ['DELETE', '/apiv2/hash/field', { key: 'hash', field: 'f' }],
      ['POST', '/apiv2/xset/member', { key: 'stream', timestamp: '*', field: 'f', value: 'v' }],
      ['DELETE', '/apiv2/xset/member', { key: 'stream', timestamp: '1-1' }],
    ];

    for (const [method, urlPath, fields] of cases) {
      for (const missing of Object.keys(fields)) {
        it(`${method} ${urlPath} without "${missing}": 400`, async function () {
          const body = { ...fields };
          delete body[missing];
          const res = await request(app, method, urlPath, { connectionId, ...body });
          expect(res.status).to.equal(400);
          expect(await res.json()).to.deep.equal({ success: false, message: `Missing "${missing}"` });
        });
      }
    }

    it('editing a set or sorted set member without the new value keeps the old member (crashed before)', async function () {
      await redis.sadd('set', 'a');
      await redis.zadd('zset', 1, 'a');
      await fails(['PUT', '/apiv2/set/member'], { key: 'set', oldValue: 'a' }, 400);
      await fails(['PUT', '/apiv2/zset/member'], { key: 'zset', oldValue: 'a', score: '2' }, 400);
      expect(await redis.smembers('set')).to.deep.equal(['a']);
      expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['a', '1']);
      expect((await app.fetch('/healthcheck')).status).to.equal(200);
    });

    it('accepts numbers in JSON bodies', async function () {
      await redis.rpush('list', 'a');
      let res = await request(
        app,
        'PUT',
        '/apiv2/list/value',
        { connectionId, key: 'list', index: 0, value: 'b' },
        true,
      );
      expect(res.status).to.equal(200);
      res = await request(app, 'POST', '/apiv2/zset/member', { connectionId, key: 'zset', score: 2, value: 7 }, true);
      expect(res.status).to.equal(200);
      expect(await redis.lrange('list', 0, -1)).to.deep.equal(['b']);
      expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['7', '2']);
    });

    it('returns 404 for an unknown or missing connectionId', async function () {
      let res = await request(app, 'POST', '/apiv2/set/member', {
        connectionId: 'R:unknown:1:0',
        key: 's',
        value: 'v',
      });
      expect(res.status).to.equal(404);
      res = await request(app, 'POST', '/apiv2/set/member', { key: 's', value: 'v' });
      expect(res.status).to.equal(404);
      expect(await redis.exists('s')).to.equal(0);
    });
  });

  describe('legacy apiv1 routes', function () {
    it('POST /apiv1/listvalue adds a list value', async function () {
      await ok(['POST', '/apiv1/listvalue/'], {
        key: 'list',
        type: 'rpush',
        stringValue: 'v',
        listConnectionId: connectionId,
      });
      expect(await redis.lrange('list', 0, -1)).to.deep.equal(['v']);
    });

    it('POST /apiv1/editListValue edits a list value', async function () {
      await redis.rpush('list', 'a');
      await ok(['POST', '/apiv1/editListValue'], {
        listKey: 'list',
        listIndex: '0',
        listValue: 'b',
        listConnectionId: connectionId,
      });
      expect(await redis.lrange('list', 0, -1)).to.deep.equal(['b']);
    });

    it('POST /apiv1/setmember adds a set member', async function () {
      await ok(['POST', '/apiv1/setmember/'], { setKey: 'set', setMemberName: 'm', setConnectionId: connectionId });
      expect(await redis.smembers('set')).to.deep.equal(['m']);
    });

    it('POST /apiv1/editSetMember replaces a set member', async function () {
      await redis.sadd('set', 'a');
      await ok(['POST', '/apiv1/editSetMember'], {
        setKey: 'set',
        setOldMember: 'a',
        setMember: 'b',
        setConnectionId: connectionId,
      });
      expect(await redis.smembers('set')).to.deep.equal(['b']);
    });

    it('POST /apiv1/editZSetMember replaces a sorted set member', async function () {
      await redis.zadd('zset', 1, 'a');
      await ok(['POST', '/apiv1/editZSetMember'], {
        zSetKey: 'zset',
        zSetOldValue: 'a',
        zSetValue: 'b',
        zSetScore: '3',
        zSetConnectionId: connectionId,
      });
      expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['b', '3']);
    });

    it('POST /apiv1/editHashRow sets a hash field', async function () {
      await ok(['POST', '/apiv1/editHashRow'], {
        hashKey: 'hash',
        hashField: 'f',
        hashFieldValue: 'v',
        hashConnectionId: connectionId,
      });
      expect(await redis.hgetall('hash')).to.deep.equal({ f: 'v' });
    });

    it('returns 400 for missing fields', async function () {
      await redis.sadd('set', 'a');
      const res = await request(app, 'POST', '/apiv1/editSetMember', {
        setKey: 'set',
        setOldMember: 'a',
        setConnectionId: connectionId,
      });
      expect(res.status).to.equal(400);
      expect(await res.json()).to.deep.equal({ success: false, message: 'Missing "setMember"' });
      expect(await redis.smembers('set')).to.deep.equal(['a']);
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

    it('rejects every member change with 403', async function () {
      const routes = [
        ...[
          '/apiv2/list/value',
          '/apiv2/set/member',
          '/apiv2/zset/member',
          '/apiv2/hash/field',
          '/apiv2/xset/member',
        ].flatMap((base) => Object.values(STYLES).flatMap((style) => Object.values(style(base)))),
        ['POST', '/apiv1/listvalue/'],
        ['POST', '/apiv1/setmember/'],
        ['POST', '/apiv1/editListValue'],
        ['POST', '/apiv1/editSetMember'],
        ['POST', '/apiv1/editZSetMember'],
        ['POST', '/apiv1/editHashRow'],
      ];
      for (const [method, urlPath] of routes) {
        const res = await request(readOnlyApp, method, urlPath, { connectionId, key: 'k', value: 'v' });
        expect(res.status, `${method} ${urlPath}`).to.equal(403);
        expect(await res.json()).to.deep.equal({ status: 'FAIL', message: 'read-only mode' });
      }
      expect(await redis.exists('k')).to.equal(0);
    });
  });
});
