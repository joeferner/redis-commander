// API v3 integration tests of the ImportExportController: export as a file download (formats, prefix), import of a
// file upload, the single use token of downloads, read-only mode, the size limit of uploads

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig, MARKER_KEY } from './helpers/redis.js';

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;
const BINARY = Buffer.from([0x00, 0xff, 0x0a, 0x22, 0x5c, 0x61]); // \0, invalid utf-8, \n, ", \, a

/** expects a Problem Details response, returns its body */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  return res.json();
}

/** the url of an export */
const exportUrl = (params = {}) => `/api/v3/export?${new URLSearchParams({ connectionId, ...params })}`;

/** POST /api/v3/import with the text as file */
function importFile(target, text, { clear, headers = {}, id = connectionId } = {}) {
  const form = new FormData();
  form.set('connectionId', id);
  if (text !== undefined) form.set('file', new Blob([text]), 'db.redis');
  if (clear !== undefined) form.set('clear', String(clear));
  return target.fetch('/api/v3/import', { method: 'POST', body: form, headers });
}

/** the lines of an export without the marker key of the test database, sorted (keys are exported in scan order) */
const lines = (text) =>
  text
    .split('\n')
    .filter((line) => line && !line.includes(MARKER_KEY))
    .sort();

describe('API v3 import and export', function () {
  let app;
  let redis;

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

  describe('GET /api/v3/export', function () {
    it('exports Redis commands as a download, binary data as \\x escapes', async function () {
      await redis.set('s', BINARY);
      await redis.rpush('l', 'a', 'b');
      const res = await app.fetch(exportUrl());
      expect(res.status).to.equal(200);
      expect(res.headers.get('content-type')).to.equal('text/plain; charset=utf-8');
      expect(res.headers.get('content-disposition')).to.match(/^attachment; filename="?db\.\d+\.redis"?/);
      expect(lines(await res.text())).to.deep.equal([
        'RPUSH "l" "a"',
        'RPUSH "l" "b"',
        'SET "s" "\\x00\\xff\\n\\"\\\\a"',
      ]);
    });

    it('exports only the keys of the prefix, as JSON', async function () {
      await redis.set('user:1', 'a');
      await redis.set('other', 'b');
      const res = await app.fetch(exportUrl({ type: 'json', keyPrefix: 'user:' }));
      expect(res.headers.get('content-type')).to.match(/^application\/json/);
      expect(res.headers.get('content-disposition')).to.match(/filename="?db\.\d+\.json"?/);
      expect(await res.json()).to.deep.equal({ 'user:1': 'a' });
    });

    it('exports an empty JSON object without keys', async function () {
      const res = await app.fetch(exportUrl({ type: 'json', keyPrefix: 'nothing:' }));
      expect(res.status).to.equal(200);
      expect(await res.text()).to.equal('{}');
    });

    it('round trips with the import, dump-base64 too', async function () {
      await redis.set('s', BINARY);
      await redis.zadd('z', 1.5, 'm');
      await redis.expire('s', 1000);
      for (const type of ['redis', 'dump-base64']) {
        // without the marker key: RESTORE refuses existing keys
        const text = (await (await app.fetch(exportUrl({ type }))).text())
          .split('\n')
          .filter((line) => !line.includes(MARKER_KEY))
          .join('\n');
        await flushTestDb();
        const res = await importFile(app, text);
        expect(res.status).to.equal(200);
        expect((await res.json()).failed).to.equal(0);
        expect((await redis.getBuffer('s')).equals(BINARY), type).to.equal(true);
        expect(await redis.zscore('z', 'm')).to.equal('1.5');
        expect(await redis.ttl('s')).to.be.within(990, 1000);
      }
    });

    it('validates the query: 400, 404 for an unknown connection', async function () {
      await expectProblem(await app.fetch(exportUrl({ type: 'csv' })), 400);
      await expectProblem(await app.fetch(exportUrl({ connectionId: 'R:unknown:1:0' })), 404);
    });
  });

  describe('POST /api/v3/import', function () {
    it('runs the commands of the file, reports the failed ones by line', async function () {
      await redis.set('kept', '1');
      const res = await importFile(app, 'SET a 1\nFLUSHALL\nRPUSH a x\nSADD b "m 1"\n');
      expect(res.status).to.equal(200);
      const body = await res.json();
      expect(body).to.include({ imported: 2, failed: 2 });
      expect(body.errors).to.have.length(2);
      expect(body.errors[0]).to.match(/^line 2: command "FLUSHALL" is not allowed/);
      expect(body.errors[1]).to.match(/^line 3: WRONGTYPE/);
      expect(await redis.get('kept')).to.equal('1');
      expect(await redis.smembers('b')).to.deep.equal(['m 1']);
    });

    it('deletes all keys first with clear', async function () {
      await redis.set('old', '1');
      const res = await importFile(app, `SET ${MARKER_KEY} x\nSET new 1\n`, { clear: true });
      expect((await res.json()).imported).to.equal(2);
      expect(await redis.exists('old')).to.equal(0);
      expect(await redis.get('new')).to.equal('1');
    });

    it('validates the request: 422 without a file, 404 for an unknown connection', async function () {
      await expectProblem(await importFile(app, undefined), 422);
      await expectProblem(await importFile(app, 'SET a 1', { clear: 'yes' }), 422);
      await expectProblem(await importFile(app, 'SET a 1', { id: 'R:unknown:1:0' }), 404);
      expect(await redis.exists('a')).to.equal(0);
    });

    it('rejects files larger than server.clientMaxBodySize with 422', async function () {
      const smallApp = await startApp({ env: { CLIENT_MAX_BODY_SIZE: '1kb' } });
      try {
        await expectProblem(await importFile(smallApp, `SET a "${'x'.repeat(2000)}"`), 422);
        expect(await redis.exists('a')).to.equal(0);
        expect((await importFile(smallApp, 'SET a 1')).status).to.equal(200);
      } finally {
        await smallApp.stop();
      }
    });
  });

  it('rejects the import in read-only mode with 403, the export is allowed', async function () {
    const readOnlyApp = await startApp({ args: ['--read-only'] });
    try {
      await expectProblem(await importFile(readOnlyApp, 'SET a 1'), 403);
      expect(await redis.exists('a')).to.equal(0);
      expect((await readOnlyApp.fetch(exportUrl())).status).to.equal(200);
    } finally {
      await readOnlyApp.stop();
    }
  });

  describe('with http auth', function () {
    let securedApp;

    beforeAll(async function () {
      securedApp = await startApp({ args: ['--http-auth-username', 'admin', '--http-auth-password', 'pw'] });
    });

    afterAll(async function () {
      if (securedApp) await securedApp.stop();
    });

    async function signIn() {
      const res = await securedApp.fetch('/api/v3/auth/signin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'pw' }),
      });
      expect(res.status).to.equal(200);
      return res.json();
    }

    it('exports with a single use token in the query string, once', async function () {
      await redis.set('k', 'v');
      const { bearerToken, queryToken } = await signIn();
      await expectProblem(await securedApp.fetch(exportUrl()), 401);
      const res = await securedApp.fetch(exportUrl({ token: queryToken }));
      expect(res.status).to.equal(200);
      expect(lines(await res.text())).to.deep.equal(['SET "k" "v"']);
      // used
      await expectProblem(await securedApp.fetch(exportUrl({ token: queryToken })), 401);
      // session tokens are not accepted in urls
      await expectProblem(await securedApp.fetch(exportUrl({ token: bearerToken })), 401);
    });

    it('exports with the session token in the header', async function () {
      const { bearerToken } = await signIn();
      const res = await securedApp.fetch(exportUrl(), { headers: { authorization: `Bearer ${bearerToken}` } });
      expect(res.status).to.equal(200);
    });

    it('imports with the session token in the header only', async function () {
      const { bearerToken, queryToken } = await signIn();
      await expectProblem(await importFile(securedApp, 'SET a 1'), 401);
      const form = new FormData();
      form.set('connectionId', connectionId);
      form.set('file', new Blob(['SET a 1']), 'db.redis');
      await expectProblem(
        await securedApp.fetch(`/api/v3/import?token=${queryToken}`, { method: 'POST', body: form }),
        401,
      );
      expect(await redis.exists('a')).to.equal(0);
      const res = await importFile(securedApp, 'SET a 1', { headers: { authorization: `Bearer ${bearerToken}` } });
      expect(res.status).to.equal(200);
      expect(await redis.get('a')).to.equal('1');
    });
  });
});
