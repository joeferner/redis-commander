// API integration tests: keys tree (GET /keystree) and keys listing (GET /keys)

import { describe, it, beforeAll, afterAll, afterEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, MARKER_KEY } from './helpers/redis.js';

const REQUEST_TIMEOUT_MS = 5000;

/** GET with a timeout, a request that never gets an answer fails the test instead of hanging */
async function get(app, urlPath) {
  return app.fetch(urlPath, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function getJson(app, urlPath) {
  const res = await get(app, urlPath);
  expect(res.status, `status of ${urlPath}`).to.equal(200);
  return res.json();
}

async function getConnectionId(app) {
  const body = await getJson(app, '/connections');
  return encodeURIComponent(body.connections[0].conId);
}

/** tree nodes by keyName */
function byKeyName(tree) {
  return Object.fromEntries(tree.data.map((node) => [node.keyName, node]));
}

async function seedKeys() {
  const redis = await getTestRedis();
  await redis.set('user:1', 'a');
  await redis.set('user:2', 'b');
  await redis.rpush('user:list', 'x', 'y', 'z');
  await redis.hset('user:hash', 'f', 'v');
  await redis.sadd('set', 'a', 'b');
  await redis.zadd('zset', 1, 'a', 2, 'b', 3, 'c');
  await redis.xadd('stream', '*', 'f', 'v');
  await redis.set(':starts-with-colon', 'x');
  await redis.set('double::colon', 'x');
  await redis.set('a*b:1', 'pattern chars');
  await redis.set('axb:1', 'matched by a*b if not escaped');
  await redis.set('dir/with/slashes', 'x');
  await redis.set('ü:ñ', 'unicode');
  await redis.set(Buffer.from([0x62, 0xff, 0x3a, 0x01]), 'binary key, invalid utf-8');
}

describe('api: keys', function () {
  let app;
  let connId;

  beforeAll(async function () {
    await flushTestDb();
    await seedKeys();
    app = await startApp();
    connId = await getConnectionId(app);
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  describe('GET /apiv2/keystree/:connectionId (root)', function () {
    let nodes;
    let tree;

    beforeAll(async function () {
      tree = await getJson(app, `/apiv2/keystree/${connId}`);
      nodes = byKeyName(tree);
    });

    it('groups keys by folding char into folders with a count of keys', function () {
      expect(nodes['user:']).to.deep.include({
        id: `${decodeURIComponent(connId)}:user:`,
        text: 'user:* (4)',
        count: 4,
        children: true,
        state: { opened: false },
      });
      expect(nodes['user:']).to.not.have.property('rel');
    });

    it('returns keys without folding char as leaves with type and size', function () {
      expect(nodes['set']).to.deep.include({ text: 'set (2)', count: 0, rel: 'set' });
      expect(nodes['zset']).to.deep.include({ text: 'zset (3)', count: 0, rel: 'zset' });
      expect(nodes['stream']).to.deep.include({ text: 'stream (1)', count: 0, rel: 'stream' });
      expect(nodes[MARKER_KEY]).to.deep.include({ text: MARKER_KEY, rel: 'string' });
      expect(nodes['set']).to.not.have.property('children');
    });

    it('keeps a key starting with the folding char as one leaf', function () {
      expect(nodes[':starts-with-colon']).to.deep.include({ text: ':starts-with-colon', rel: 'string' });
    });

    it('does not fold at other characters like "/"', function () {
      expect(nodes['dir/with/slashes']).to.deep.include({ text: 'dir/with/slashes', rel: 'string' });
    });

    it('sorts nodes by text', function () {
      const texts = tree.data.map((node) => node.text);
      expect(texts).to.deep.equal([...texts].sort());
    });

    it('lists unicode keys', function () {
      expect(nodes['ü:']).to.deep.include({ text: 'ü:* (1)', children: true });
    });

    it('replaces invalid utf-8 bytes in key names (binary keys cannot be opened)', function () {
      // current limitation: keys are read as utf-8 strings, the new API will support binary keys
      expect(nodes['b�:']).to.deep.include({ text: 'b�:* (1)', children: true });
    });
  });

  describe('GET /apiv2/keystree/:connectionId/:prefix', function () {
    it('lists the keys below a folder, with the prefix removed from the text', async function () {
      const nodes = byKeyName(await getJson(app, `/apiv2/keystree/${connId}/user%3A`));
      expect(Object.keys(nodes).sort()).to.deep.equal(['1', '2', 'hash', 'list']);
      expect(nodes['list']).to.deep.include({
        id: `${decodeURIComponent(connId)}:user:list`,
        text: 'list (3)',
        rel: 'list',
      });
      // hashes and strings get no size
      expect(nodes['hash']).to.deep.include({ text: 'hash', rel: 'hash' });
      expect(nodes['1']).to.deep.include({ text: '1', rel: 'string' });
    });

    it('accepts the prefix unencoded in the path', async function () {
      const nodes = byKeyName(await getJson(app, `/apiv2/keystree/${connId}/user:`));
      expect(Object.keys(nodes).sort()).to.deep.equal(['1', '2', 'hash', 'list']);
    });

    it('escapes glob characters in the prefix', async function () {
      const nodes = byKeyName(await getJson(app, `/apiv2/keystree/${connId}/a*b%3A`));
      expect(Object.keys(nodes)).to.deep.equal(['1']);
      expect(nodes['1'].id).to.equal(`${decodeURIComponent(connId)}:a*b:1`);
    });

    it('returns a folder for an empty part between two folding chars', async function () {
      const nodes = byKeyName(await getJson(app, `/apiv2/keystree/${connId}/double%3A`));
      expect(nodes[':']).to.deep.include({ text: ':* (1)', children: true });
      const leaves = byKeyName(await getJson(app, `/apiv2/keystree/${connId}/double%3A%3A`));
      expect(leaves['colon']).to.deep.include({ rel: 'string' });
    });

    it('lists keys below a unicode prefix', async function () {
      const nodes = byKeyName(await getJson(app, `/apiv2/keystree/${connId}/${encodeURIComponent('ü:')}`));
      expect(nodes['ñ']).to.deep.include({ id: `${decodeURIComponent(connId)}:ü:ñ`, rel: 'string' });
    });

    it('returns an empty list for a prefix without keys', async function () {
      expect(await getJson(app, `/apiv2/keystree/${connId}/nothing%3A`)).to.deep.equal({ data: [] });
    });

    it('is the same in apiv1', async function () {
      const v1 = await getJson(app, `/apiv1/keystree/${connId}/user%3A`);
      const v2 = await getJson(app, `/apiv2/keystree/${connId}/user%3A`);
      expect(v1).to.deep.equal(v2);
    });

    it('returns 404 for an unknown connection', async function () {
      const res = await get(app, '/apiv2/keystree/R%3Aunknown%3A1%3A0/user%3A');
      expect(res.status).to.equal(404);
    });
  });

  describe('GET /apiv2/keys/:connectionId/:pattern', function () {
    it('returns the keys matching a glob pattern, sorted', async function () {
      expect(await getJson(app, `/apiv2/keys/${connId}/user*`)).to.deep.equal({
        data: ['user:1', 'user:2', 'user:hash', 'user:list'],
      });
    });

    it('folds the matches after the pattern length at the next folding char', async function () {
      // used by the CLI autocomplete: "u*" -> "user:" instead of all keys below it
      expect(await getJson(app, `/apiv2/keys/${connId}/u*`)).to.deep.equal({ data: ['user:'] });
    });

    it('does not escape glob characters (the path is a pattern)', async function () {
      expect(await getJson(app, `/apiv2/keys/${connId}/a%3Fb%3A1`)).to.deep.equal({ data: ['a*b:1', 'axb:1'] });
    });

    it('ignores the limit query parameter', async function () {
      // the CLI autocomplete sends limit=20, the server always uses its own limit of 100
      const body = await getJson(app, `/apiv2/keys/${connId}/user*?limit=1`);
      expect(body.data).to.have.length(4);
    });

    it('returns an empty list if nothing matches', async function () {
      expect(await getJson(app, `/apiv2/keys/${connId}/nothing*`)).to.deep.equal({ data: [] });
    });
  });

  describe('options', function () {
    let other;

    afterEach(async function () {
      if (other) await other.stop();
      other = null;
    });

    it('--folding-char changes where keys are grouped', async function () {
      other = await startApp({ args: ['--folding-char', '/'] });
      const nodes = byKeyName(await getJson(other, `/apiv2/keystree/${await getConnectionId(other)}`));
      expect(nodes['dir/']).to.deep.include({ text: 'dir/* (1)', children: true });
      expect(nodes['user:1']).to.deep.include({ rel: 'string' });
    });

    it('--root-pattern limits the keys of the root level', async function () {
      other = await startApp({ args: ['--root-pattern', 'user:*'] });
      const nodes = byKeyName(await getJson(other, `/apiv2/keystree/${await getConnectionId(other)}`));
      expect(Object.keys(nodes)).to.deep.equal(['user:']);
    });

    it('--no-use-scan (KEYS command) returns the same tree', async function () {
      other = await startApp({ args: ['--no-use-scan'] });
      const otherId = await getConnectionId(other);
      const withKeys = await getJson(other, `/apiv2/keystree/${otherId}/user%3A`);
      const withScan = await getJson(app, `/apiv2/keystree/${connId}/user%3A`);
      expect(withKeys).to.deep.equal(withScan);
    });
  });

  describe('user not allowed to list keys', function () {
    const user = 'redis-commander-test-noscan';
    let noScanApp;
    let noScanId;

    beforeAll(async function () {
      const redis = await getTestRedis();
      await redis.call('ACL', 'SETUSER', user, 'reset', 'on', '>pw', '~*', '+@all', '-scan', '-keys');
      noScanApp = await startApp({ args: ['--redis-username', user, '--redis-password', 'pw'] });
      noScanId = await getConnectionId(noScanApp);
    });

    afterAll(async function () {
      if (noScanApp) await noScanApp.stop();
      const redis = await getTestRedis();
      await redis.call('ACL', 'DELUSER', user);
    });

    it('keys tree answers with an error instead of never responding', async function () {
      const res = await get(noScanApp, `/apiv2/keystree/${noScanId}`);
      expect(res.status).to.equal(500);
      expect(await res.text()).to.match(/NOPERM/);
    });

    it('keys listing answers with an error', async function () {
      const res = await get(noScanApp, `/apiv2/keys/${noScanId}/user*`);
      expect(res.status).to.equal(500);
      expect(await res.text()).to.match(/NOPERM/);
    });
  });
});
