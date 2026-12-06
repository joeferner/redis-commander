// API integration tests: key details, create, rename, delete, decode for every type

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis } from './helpers/redis.js';

const TIMEOUT_MS = 5000;

describe('api: key details, create, rename, delete', function () {
  let app;
  let connId;
  let redis;
  let hasJsonModule;

  /** url of a key, the key name url-encoded */
  const keyUrl = (key, api = 'apiv2') => `/${api}/key/${connId}/${encodeURIComponent(key)}`;

  const get = (urlPath) => app.fetch(urlPath, { signal: AbortSignal.timeout(TIMEOUT_MS) });

  async function getKey(key, query = '') {
    const res = await get(keyUrl(key) + query);
    expect(res.status, `status of GET ${key}`).to.equal(200);
    return res.json();
  }

  /** send a request with a form-encoded body like the browser does */
  function send(method, urlPath, fields = {}) {
    return app.fetch(urlPath, {
      method,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  async function expectOk(resPromise, text) {
    const res = await resPromise;
    const body = await res.text();
    expect(res.status, body).to.equal(200);
    if (text !== undefined) expect(body).to.equal(text);
  }

  beforeAll(async function () {
    await flushTestDb();
    redis = await getTestRedis();
    // JSON is built into Redis 8, older servers need the RedisJSON module
    hasJsonModule = (await redis.call('JSON.SET', '__json_probe__', '.', '1').catch(() => null)) === 'OK';
    await redis.del('__json_probe__');
    app = await startApp();
    const body = await (await app.fetch('/connections')).json();
    connId = encodeURIComponent(body.connections[0].conId);
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(flushTestDb);

  describe('GET /apiv2/key/:connectionId/:key', function () {
    it('string: value and ttl', async function () {
      await redis.set('str', 'hello');
      expect(await getKey('str')).to.deep.equal({ ttl: -1, key: 'str', type: 'string', value: 'hello' });
    });

    it('string with expiry: remaining ttl in seconds', async function () {
      await redis.set('expiring', 'x', 'EX', 100);
      const body = await getKey('expiring');
      expect(body.ttl).to.be.within(90, 100);
    });

    it('string with control characters: type "binary" with base64 value', async function () {
      await redis.set('bin', Buffer.from([0x01, 0x02, 0x41]));
      expect(await getKey('bin')).to.deep.equal({ ttl: -1, key: 'bin', type: 'binary', value: 'AQJB' });
    });

    it('list: first 20 items with index, paging info and length', async function () {
      const values = Array.from({ length: 25 }, (_, i) => `v${i}`);
      await redis.rpush('list', ...values);
      const body = await getKey('list');
      expect(body).to.include({ key: 'list', type: 'list', ttl: -1, beginning: true, end: false, length: 25 });
      expect(body.items).to.have.length(20);
      expect(body.items[0]).to.deep.equal({ number: 0, value: 'v0' });
      expect(body.items[19]).to.deep.equal({ number: 19, value: 'v19' });
    });

    it('list: next page with ?index=', async function () {
      await redis.rpush('list', ...Array.from({ length: 25 }, (_, i) => `v${i}`));
      const body = await getKey('list', '?index=20');
      expect(body).to.include({ beginning: false, end: true, length: 25 });
      expect(body.items.map((item) => item.number)).to.deep.equal([20, 21, 22, 23, 24]);
      expect(body.items[0].value).to.equal('v20');
    });

    it('set: all members', async function () {
      await redis.sadd('set', 'a', 'b', 'c');
      const body = await getKey('set');
      expect(body).to.include({ key: 'set', type: 'set', ttl: -1 });
      expect(body.members.sort()).to.deep.equal(['a', 'b', 'c']);
    });

    it('zset: members by descending score, scores as strings', async function () {
      await redis.zadd('zset', 1, 'low', 2.5, 'mid', 10, 'high');
      const body = await getKey('zset');
      expect(body).to.include({ key: 'zset', type: 'zset', ttl: -1, beginning: true, end: true, length: 3 });
      expect(body.items).to.deep.equal([
        { score: '10', value: 'high', number: 0 },
        { score: '2.5', value: 'mid', number: 1 },
        { score: '1', value: 'low', number: 2 },
      ]);
    });

    it('zset: next page with ?index=', async function () {
      const args = [];
      for (let i = 0; i < 25; i++) args.push(i, `m${i}`);
      await redis.zadd('zset', ...args);
      const body = await getKey('zset', '?index=20');
      expect(body).to.include({ beginning: false, end: true, length: 25 });
      expect(body.items.map((item) => item.value)).to.deep.equal(['m4', 'm3', 'm2', 'm1', 'm0']);
    });

    it('hash: all fields and values', async function () {
      await redis.hset('hash', 'f1', 'v1', 'f2', 'v2');
      expect(await getKey('hash')).to.deep.equal({
        ttl: -1,
        key: 'hash',
        type: 'hash',
        data: { f1: 'v1', f2: 'v2' },
      });
    });

    it('GET /apiv2/hash/key: the value of one hash field', async function () {
      await redis.hset('hash', 'f1', 'v1');
      const res = await get(`/apiv2/hash/key/${connId}/hash?field=f1`);
      expect(await res.json()).to.deep.equal({ key: 'hash', field: 'f1', data: 'v1' });
      const missing = await get(`/apiv2/hash/key/${connId}/hash?field=nope`);
      expect(await missing.json()).to.deep.equal({ key: 'hash', field: 'nope', data: null });
    });

    it('GET /apiv2/hash/key: 400 without field', async function () {
      const res = await get(`/apiv2/hash/key/${connId}/hash`);
      expect(res.status).to.equal(400);
      expect(await res.json()).to.deep.equal({ success: false, message: 'Missing "field" query parameter' });
    });

    it('stream: entries with id, field and value', async function () {
      await redis.xadd('stream', '1-1', 'f1', 'v1');
      await redis.xadd('stream', '2-1', 'f2', 'v2');
      expect(await getKey('stream')).to.deep.equal({
        ttl: -1,
        key: 'stream',
        type: 'stream',
        items: [
          { timestamp: '1-1', field: 'f1', value: 'v1', number: 1 },
          { timestamp: '2-1', field: 'f2', value: 'v2', number: 2 },
        ],
        beginning: '-',
        end: 20,
        length: 2,
      });
    });

    it('stream: returns only the first field of entries with several fields', async function () {
      // current limitation: the other field/value pairs of an entry are dropped
      await redis.xadd('stream', '1-1', 'f1', 'v1', 'f2', 'v2');
      expect((await getKey('stream')).items).to.deep.equal([{ timestamp: '1-1', field: 'f1', value: 'v1', number: 1 }]);
    });

    it('ReJSON: the JSON document as string', async function (ctx) {
      if (!hasJsonModule) ctx.skip();
      await redis.call('JSON.SET', 'json', '.', '{"a":[1,2],"b":"x"}');
      expect(await getKey('json')).to.deep.equal({
        ttl: -1,
        key: 'json',
        type: 'ReJSON-RL',
        value: '{"a":[1,2],"b":"x"}',
      });
    });

    it('missing key: type "none" without ttl', async function () {
      expect(await getKey('missing')).to.deep.equal({ key: 'missing', type: 'none' });
    });

    it('key names with "/", "%", spaces and unicode', async function () {
      for (const key of ['a/b/c', '100%', 'with space', 'ü:ñ:漢字']) {
        await redis.set(key, `value of ${key}`);
        expect((await getKey(key)).value, key).to.equal(`value of ${key}`);
      }
    });

    it('accepts "/" in the key unencoded', async function () {
      await redis.set('a/b/c', 'nested');
      const res = await get(`/apiv2/key/${connId}/a/b/c`);
      expect((await res.json()).value).to.equal('nested');
    });

    it('is the same in apiv1', async function () {
      await redis.rpush('list', 'a', 'b');
      const v1 = await (await get(keyUrl('list', 'apiv1'))).json();
      expect(v1).to.deep.equal(await getKey('list'));
    });

    it('returns 404 for an unknown connection', async function () {
      const res = await get('/apiv2/key/R%3Aunknown%3A1%3A0/str');
      expect(res.status).to.equal(404);
    });

    describe('--max-hash-field-size', function () {
      let limitedApp;

      beforeAll(async function () {
        limitedApp = await startApp({ args: ['--max-hash-field-size', '10'] });
      });

      afterAll(async function () {
        if (limitedApp) await limitedApp.stop();
      });

      it('returns null for fields larger than the limit', async function () {
        await redis.hset('hash', 'small', 'tiny', 'large', 'x'.repeat(50));
        const res = await limitedApp.fetch(`/apiv2/key/${connId}/hash`);
        expect((await res.json()).data).to.deep.equal({ small: 'tiny', large: null });
      });
    });
  });

  describe('POST /apiv2/key/:connectionId/:key (create)', function () {
    it('string', async function () {
      await expectOk(send('POST', keyUrl('new'), { keyType: 'string', stringValue: 'hello' }), 'OK');
      expect(await redis.get('new')).to.equal('hello');
    });

    it('string: overwrites an existing value', async function () {
      await redis.set('new', 'old');
      await expectOk(send('POST', keyUrl('new'), { keyType: 'string', stringValue: 'new' }));
      expect(await redis.get('new')).to.equal('new');
    });

    it('list: adds the value at the head', async function () {
      await redis.rpush('list', 'existing');
      await expectOk(send('POST', keyUrl('list'), { keyType: 'list', stringValue: 'first' }), 'ok');
      expect(await redis.lrange('list', 0, -1)).to.deep.equal(['first', 'existing']);
    });

    it('set', async function () {
      await expectOk(send('POST', keyUrl('set'), { keyType: 'set', stringValue: 'member' }), 'ok');
      expect(await redis.smembers('set')).to.deep.equal(['member']);
    });

    it('zset: with score', async function () {
      await expectOk(send('POST', keyUrl('zset'), { keyType: 'zset', stringValue: 'm', keyScore: '7' }), 'ok');
      expect(await redis.zrange('zset', 0, -1, 'WITHSCORES')).to.deep.equal(['m', '7']);
    });

    it('zset: drops the decimal places of the score', async function () {
      // current behavior: the score is parsed with parseInt
      await expectOk(send('POST', keyUrl('zset'), { keyType: 'zset', stringValue: 'm', keyScore: '1.5' }));
      expect(await redis.zscore('zset', 'm')).to.equal('1');
    });

    it('hash: field and value', async function () {
      await expectOk(send('POST', keyUrl('hash'), { keyType: 'hash', fieldName: 'f', stringValue: 'v' }), 'ok');
      expect(await redis.hgetall('hash')).to.deep.equal({ f: 'v' });
    });

    it('stream: entry with generated id, field and value', async function () {
      await expectOk(
        send('POST', keyUrl('stream'), { keyType: 'stream', keyTimestamp: '*', fieldValue: 'f', stringValue: 'v' }),
        'ok',
      );
      // read back via the app: lib/ioredis-stream.js (loaded by other tests in this process) changes the
      // xrange reply format of every ioredis client
      expect(await redis.xlen('stream')).to.equal(1);
      const [entry] = (await getKey('stream')).items;
      expect(entry).to.include({ field: 'f', value: 'v' });
      expect(entry.timestamp).to.match(/^\d+-\d+$/);
    });

    it('ReJSON', async function (ctx) {
      if (!hasJsonModule) ctx.skip();
      await expectOk(send('POST', keyUrl('json'), { keyType: 'ReJSON-RL', stringValue: '{"a":[1,2]}' }), 'OK');
      expect(await redis.call('JSON.GET', 'json')).to.equal('{"a":[1,2]}');
    });

    it('without keyType: adds to an existing key of its type', async function () {
      await redis.sadd('set', 'a');
      await expectOk(send('POST', keyUrl('set'), { stringValue: 'b' }));
      expect((await redis.smembers('set')).sort()).to.deep.equal(['a', 'b']);
    });

    it('without keyType: creates a string for a new key', async function () {
      await expectOk(send('POST', keyUrl('new'), { stringValue: 'v' }), 'OK');
      expect(await redis.get('new')).to.equal('v');
    });

    it('decodes HTML entities in the value', async function () {
      // current behavior: &amp; &lt; &gt; &quot; &apos; are decoded, unknown entities become \0
      await expectOk(send('POST', keyUrl('new'), { keyType: 'string', stringValue: 'a&amp;b &lt;x&gt; &foo;' }));
      expect(await redis.get('new')).to.equal('a&b <x> \u0000');
    });

    it('creates keys with "/", "%" and unicode in the name', async function () {
      for (const key of ['a/b', '50%', 'ü:漢字']) {
        await expectOk(send('POST', keyUrl(key), { keyType: 'string', stringValue: key }));
        expect(await redis.get(key)).to.equal(key);
      }
    });

    it('returns 400 without stringValue (crashed the server before)', async function () {
      const res = await send('POST', keyUrl('new'), { keyType: 'string' });
      expect(res.status).to.equal(400);
      expect(await res.text()).to.equal('Missing "stringValue"');
      expect((await get('/healthcheck')).status).to.equal(200);
    });

    it('returns 500 for an unknown keyType', async function () {
      const res = await send('POST', keyUrl('new'), { keyType: 'bogus', stringValue: 'v' });
      expect(res.status).to.equal(500);
      expect(await res.text()).to.match(/Unhandled type bogus/);
    });

    it('returns 500 when adding to a key of another type', async function () {
      await redis.set('str', 'x');
      const res = await send('POST', keyUrl('str'), { keyType: 'list', stringValue: 'v' });
      expect(res.status).to.equal(500);
      expect(await res.text()).to.match(/WRONGTYPE/);
    });
  });

  describe('rename', function () {
    it('PATCH /apiv2/key: renames the key, keeping value and type', async function () {
      await redis.rpush('old', 'a', 'b');
      await expectOk(send('PATCH', keyUrl('old'), { key: 'new' }), '"ok"');
      expect(await redis.exists('old')).to.equal(0);
      expect(await redis.lrange('new', 0, -1)).to.deep.equal(['a', 'b']);
    });

    it('POST with action=patch in the body (used by the UI)', async function () {
      await redis.set('old', 'v');
      await expectOk(send('POST', keyUrl('old'), { key: 'new', force: 'false', action: 'patch' }), '"ok"');
      expect(await redis.get('new')).to.equal('v');
    });

    it('POST with ?action=patch', async function () {
      await redis.set('old', 'v');
      await expectOk(send('POST', keyUrl('old') + '?action=patch', { key: 'new' }), '"ok"');
      expect(await redis.get('new')).to.equal('v');
    });

    it('does not overwrite an existing key without force', async function () {
      await redis.set('old', 'old value');
      await redis.set('new', 'new value');
      const res = await send('PATCH', keyUrl('old'), { key: 'new' });
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({
        error: { code: 'ERR_KEY_EXISTS', title: 'Key with name "new" already exists' },
      });
      expect(await redis.get('old')).to.equal('old value');
      expect(await redis.get('new')).to.equal('new value');
    });

    it('overwrites an existing key with force=true', async function () {
      await redis.set('old', 'old value');
      await redis.set('new', 'new value');
      await expectOk(send('PATCH', keyUrl('old'), { key: 'new', force: 'true' }), '"ok"');
      expect(await redis.exists('old')).to.equal(0);
      expect(await redis.get('new')).to.equal('old value');
    });

    it('does nothing if the name is unchanged', async function () {
      await redis.set('same', 'v');
      await expectOk(send('PATCH', keyUrl('same'), { key: 'same' }), '"ok"');
      expect(await redis.get('same')).to.equal('v');
    });

    it('renames keys with special characters', async function () {
      await redis.set('a/b%c', 'v');
      await expectOk(send('PATCH', keyUrl('a/b%c'), { key: 'ü/漢字' }));
      expect(await redis.get('ü/漢字')).to.equal('v');
    });

    it('returns 500 for a missing key', async function () {
      const res = await send('PATCH', keyUrl('missing'), { key: 'new' });
      expect(res.status).to.equal(500);
      expect(await res.text()).to.match(/no such key/);
    });
  });

  describe('delete', function () {
    it('POST ?action=delete deletes the key', async function () {
      await redis.hset('hash', 'f', 'v');
      await expectOk(send('POST', keyUrl('hash') + '?action=delete'), 'ok');
      expect(await redis.exists('hash')).to.equal(0);
    });

    it('answers ok for a missing key', async function () {
      await expectOk(send('POST', keyUrl('missing') + '?action=delete'), 'ok');
    });

    it('deletes only the given key, no pattern', async function () {
      await redis.set('a*', 'literal');
      await redis.set('ab', 'other');
      await expectOk(send('POST', keyUrl('a*') + '?action=delete'));
      expect(await redis.exists('a*')).to.equal(0);
      expect(await redis.get('ab')).to.equal('other');
    });

    it('POST /apiv2/keys/:connectionId/:pattern?action=delete deletes all matching keys (branch)', async function () {
      await redis.set('user:1', 'a');
      await redis.set('user:2:x', 'b');
      await redis.set('users', 'not below user:');
      await expectOk(send('POST', `/apiv2/keys/${connId}/${encodeURIComponent('user:*')}?action=delete`), 'ok');
      expect(await redis.exists('user:1', 'user:2:x')).to.equal(0);
      expect(await redis.get('users')).to.equal('not below user:');
    });

    it('POST /apiv2/keys with another action returns 500', async function () {
      const res = await send('POST', `/apiv2/keys/${connId}/x*?action=bogus`);
      expect(res.status).to.equal(500);
      expect(await res.text()).to.match(/Invalid action/);
    });
  });

  describe('decode and encode', function () {
    it('POST ?action=decode returns the base64 decoded string value', async function () {
      await redis.set('b64', Buffer.from('hello').toString('base64'));
      await expectOk(send('POST', keyUrl('b64') + '?action=decode'), 'hello');
    });

    it('decode returns 404 for a missing key (crashed the server before)', async function () {
      const res = await send('POST', keyUrl('missing') + '?action=decode');
      expect(res.status).to.equal(404);
      expect(await res.text()).to.equal('Key "missing" not found');
      expect((await get('/healthcheck')).status).to.equal(200);
    });

    it('POST /apiv2/encodeString/:value returns the value base64 encoded', async function () {
      await expectOk(send('POST', '/apiv2/encodeString/hello'), 'aGVsbG8=');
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

    function sendReadOnly(method, urlPath, fields = {}) {
      return readOnlyApp.fetch(urlPath, {
        method,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      });
    }

    it('rejects create, rename and delete with 403', async function () {
      await redis.set('str', 'v');
      const requests = [
        ['POST', keyUrl('new'), { keyType: 'string', stringValue: 'v' }],
        ['PATCH', keyUrl('str'), { key: 'renamed' }],
        ['POST', keyUrl('str') + '?action=delete', {}],
        ['POST', `/apiv2/keys/${connId}/s*?action=delete`, {}],
      ];
      for (const [method, urlPath, fields] of requests) {
        const res = await sendReadOnly(method, urlPath, fields);
        expect(res.status, `${method} ${urlPath}`).to.equal(403);
        expect(await res.json()).to.deep.equal({ status: 'FAIL', message: 'read-only mode' });
      }
      expect(await redis.get('str')).to.equal('v');
      expect(await redis.exists('new', 'renamed')).to.equal(0);
    });

    it('still returns key details', async function () {
      await redis.set('str', 'v');
      const res = await readOnlyApp.fetch(keyUrl('str'));
      expect((await res.json()).value).to.equal('v');
    });
  });
});
