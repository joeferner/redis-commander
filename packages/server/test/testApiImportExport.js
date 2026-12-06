// API integration tests: export (GET /tools/export) and import (POST /tools/import)

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, MARKER_KEY } from './helpers/redis.js';

const TIMEOUT_MS = 5000;
const BINARY = Buffer.from([0x00, 0xff, 0x0a, 0x22, 0x5c, 0x61]); // \0, invalid utf-8, \n, ", \, a

describe('api: import/export', function () {
  let app;
  let connId;
  let redis;

  async function getConnId(targetApp) {
    const body = await (await targetApp.fetch('/connections')).json();
    return body.connections[0].conId;
  }

  /** GET /tools/export, returns the response with its body as text */
  async function exportData(query = {}, targetApp = app) {
    const connection = targetApp === app ? connId : await getConnId(targetApp);
    const res = await targetApp.fetch(`/tools/export?${new URLSearchParams({ connection, ...query })}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  /** export and return the body, expects status 200 */
  async function exportText(query) {
    const res = await exportData(query);
    expect(res.status, res.text).to.equal(200);
    return res.text;
  }

  /** export lines without the marker key of the test database, sorted (keys are exported in scan order) */
  async function exportLines(query) {
    return (await exportText(query))
      .split('\n')
      .filter((line) => line && !line.includes(MARKER_KEY))
      .map((line) => line.replace(/^(PEXPIRE .+ )(\d+)$/, (_, cmd, ms) => (ms > 990000 ? `${cmd}<ms>` : line)))
      .sort();
  }

  /** POST /tools/import as the UI does (form-encoded) or as JSON */
  async function importData(data, { clear, json = false, targetApp = app } = {}) {
    const connection = targetApp === app ? connId : await getConnId(targetApp);
    const fields = { connection, data };
    if (clear !== undefined) fields.clear = clear;
    const res = await targetApp.fetch('/tools/import', {
      method: 'POST',
      headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
      body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, body: await res.json() };
  }

  /** import, expects status 200 and no errors */
  async function importOk(data, options) {
    const res = await importData(data, options);
    expect(res.status).to.equal(200);
    expect(res.body.errorMsgs).to.deep.equal([]);
    expect(res.body.status).to.equal('OK');
    return res.body;
  }

  async function clientCount() {
    return (await redis.client('LIST')).split('\n').filter(Boolean).length;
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

  async function seedAllTypes() {
    await redis.set('string', 'he said "hi"\nbye');
    await redis.rpush('list', 'a', 'b', 'a');
    await redis.sadd('set', 'x');
    await redis.zadd('zset', 1.5, 'm1', -2, 'm2');
    await redis.hset('hash', 'f1', 'v1', 'f2', 'v 2');
    await redis.xadd('stream', '1-1', 'f1', 'v1', 'f2', 'v2');
    await redis.xadd('stream', '2-0', 'f', 'v');
    await redis.set('unicode:ü', 'ñ ✓');
    await redis.set(BINARY, BINARY);
    await redis.set('expiring', 'x', 'EX', 1000);
  }

  /** read all seeded keys back to compare before export and after import */
  async function readAllTypes() {
    return {
      string: await redis.get('string'),
      list: await redis.lrange('list', 0, -1),
      set: await redis.smembers('set'),
      zset: await redis.zrange('zset', 0, -1, 'WITHSCORES'),
      hash: await redis.hgetall('hash'),
      stream: await redis.call('XRANGE', 'stream', '-', '+'),
      unicode: await redis.get('unicode:ü'),
      binary: await redis.getBuffer(BINARY),
      expiring: await redis.get('expiring'),
    };
  }

  describe('export as redis commands', function () {
    it('writes one command per value, quoted, lists in order', async function () {
      await seedAllTypes();
      expect(await exportLines()).to.deep.equal(
        [
          'SET "string" "he said \\"hi\\"\\nbye"',
          'RPUSH "list" "a"',
          'RPUSH "list" "b"',
          'RPUSH "list" "a"',
          'SADD "set" "x"',
          'ZADD "zset" -2 "m2"',
          'ZADD "zset" 1.5 "m1"',
          'HSET "hash" "f1" "v1"',
          'HSET "hash" "f2" "v 2"',
          'XADD "stream" 1-1 "f1" "v1" "f2" "v2"',
          'XADD "stream" 2-0 "f" "v"',
          'SET "unicode:ü" "ñ ✓"',
          'SET "\\x00\\xff\\n\\"\\\\a" "\\x00\\xff\\n\\"\\\\a"',
          'SET "expiring" "x"',
          'PEXPIRE "expiring" <ms>',
        ].sort(),
      );
    });

    it('writes the lines of a key together, list elements in order', async function () {
      await redis.rpush('list', '3', '1', '2');
      await redis.set('other', 'x');
      const text = await exportText();
      expect(text).to.include('RPUSH "list" "3"\nRPUSH "list" "1"\nRPUSH "list" "2"\n');
    });

    it('writes ReJSON keys as JSON.SET', async function (ctx) {
      if ((await redis.call('JSON.SET', 'json', '$', '{"a":[1,"x"]}').catch(() => null)) !== 'OK') ctx.skip();
      expect(await exportLines()).to.deep.equal(['JSON.SET "json" $ "{\\"a\\":[1,\\"x\\"]}"']);
    });

    it('writes keys of other module types as RESTOREB64', async function (ctx) {
      if ((await redis.call('TS.CREATE', 'ts').catch(() => null)) !== 'OK') ctx.skip();
      expect(await exportLines()).to.match(/^RESTOREB64 "ts" 0 "[A-Za-z0-9+/=]+"$/);
    });

    it('exports only keys starting with keyPrefix, glob characters are not patterns', async function () {
      await redis.set('a*:1', '1');
      await redis.set('ab:1', '2');
      await redis.set('b:1', '3');
      expect(await exportLines({ keyPrefix: 'a*' })).to.deep.equal(['SET "a*:1" "1"']);
      expect(await exportLines({ keyPrefix: 'b' })).to.deep.equal(['SET "b:1" "3"']);
    });

    it('returns an empty file if no key matches', async function () {
      expect(await exportText({ keyPrefix: 'nothing' })).to.equal('');
    });

    it('sends the export as download', async function () {
      const res = await exportData();
      expect(res.headers.get('content-type')).to.equal('application/octet-stream');
      expect(res.headers.get('content-disposition')).to.match(/^attachment; filename=db\.\d+\.redis$/);
    });

    it('is the default type', async function () {
      await redis.set('k', 'v');
      expect(await exportText()).to.equal(await exportText({ type: 'redis' }));
    });
  });

  describe('export as dump-base64', function () {
    it('writes one RESTOREB64 command per key with ttl in ms', async function () {
      await redis.set('k', 'v');
      await redis.set('expiring', 'x', 'PX', 100000);
      const lines = await exportLines({ type: 'dump-base64' });
      expect(lines).to.have.length(2);
      expect(lines[0]).to.match(/^RESTOREB64 "expiring" (\d+) "[A-Za-z0-9+/=]+"$/);
      expect(Number(lines[0].split(' ')[2])).to.be.within(90000, 100000);
      expect(lines[1]).to.match(/^RESTOREB64 "k" 0 "[A-Za-z0-9+/=]+"$/);
    });
  });

  describe('export as json', function () {
    it('writes an object of key to value', async function () {
      await seedAllTypes();
      const data = JSON.parse(await exportText({ type: 'json' }));
      expect(data).to.deep.include({
        string: 'he said "hi"\nbye',
        list: ['a', 'b', 'a'],
        set: ['x'],
        zset: ['m2', 'm1'], // members only, without scores
        hash: { f1: 'v1', f2: 'v 2' },
        stream: [
          { id: '1-1', data: { f1: 'v1', f2: 'v2' } },
          { id: '2-0', data: { f: 'v' } },
        ],
        'unicode:ü': 'ñ ✓',
        expiring: 'x',
      });
    });

    it('writes ReJSON values as JSON', async function (ctx) {
      if ((await redis.call('JSON.SET', 'json', '$', '{"a":[1,"x"]}').catch(() => null)) !== 'OK') ctx.skip();
      expect(JSON.parse(await exportText({ type: 'json' })).json).to.deep.equal({ a: [1, 'x'] });
    });

    it('returns an empty object if no key matches', async function () {
      expect(await exportText({ type: 'json', keyPrefix: 'nothing' })).to.equal('{}');
    });

    it('names the download .json', async function () {
      const res = await exportData({ type: 'json' });
      expect(res.headers.get('content-disposition')).to.match(/^attachment; filename=db\.\d+\.json$/);
    });
  });

  describe('export errors', function () {
    it('returns 400 for an unknown type', async function () {
      const res = await exportData({ type: 'xml' });
      expect(res.status).to.equal(400);
      expect(res.text).to.equal('Unknown export type "xml"');
    });

    it('returns 422 without connection and 404 for an unknown connection', async function () {
      expect((await app.fetch('/tools/export')).status).to.equal(422);
      expect((await app.fetch('/tools/export?connection=R%3Aunknown%3A1%3A0')).status).to.equal(404);
    });

    it('returns 500 if the user may not list keys', async function () {
      const user = 'redis-commander-test-noscan';
      await redis.call('ACL', 'SETUSER', user, 'reset', 'on', '>pw', '~*', '+@all', '-scan', '-keys');
      const other = await startApp({ args: ['--redis-username', user, '--redis-password', 'pw'] });
      try {
        for (const type of ['redis', 'json']) {
          const res = await exportData({ type }, other);
          expect(res.status, type).to.equal(500);
          expect(res.text).to.match(/NOPERM/);
        }
      } finally {
        await other.stop();
        await redis.call('ACL', 'DELUSER', user);
      }
    });
  });

  describe('round trip', function () {
    for (const type of ['redis', 'dump-base64']) {
      it(`imports an export of type ${type} with the same values`, async function () {
        await seedAllTypes();
        const before = await readAllTypes();
        const exported = await exportText({ type });

        await redis.flushdb();
        const report = await importOk(exported);
        expect(report.inserted).to.be.above(9);
        expect(await readAllTypes()).to.deep.equal(before);
        expect(await redis.ttl('expiring')).to.be.within(990, 1000);
        expect(await redis.ttl('string')).to.equal(-1);
      });
    }

    it('imports an export of ReJSON keys', async function (ctx) {
      if ((await redis.call('JSON.SET', 'json', '$', '{"a":[1,"x"]}').catch(() => null)) !== 'OK') ctx.skip();
      const exported = await exportText();
      await redis.flushdb();
      await importOk(exported);
      expect(JSON.parse(await redis.call('JSON.GET', 'json'))).to.deep.equal({ a: [1, 'x'] });
    });
  });

  describe('import', function () {
    it('runs the commands and reports the number of commands run', async function () {
      const report = await importOk(
        [
          'SET s v',
          'RPUSH l a',
          'RPUSH l b c',
          'LPUSH l z',
          'SADD set m',
          'ZADD z 1.5 m',
          'HSET h f v',
          'XADD st 1-0 f v',
          'EXPIRE s 100',
        ].join('\n'),
      );
      expect(report).to.deep.equal({ inserted: 9, errors: 0, errorMsgs: [], status: 'OK' });
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['z', 'a', 'b', 'c']);
      expect(await redis.zscore('z', 'm')).to.equal('1.5');
      expect(await redis.ttl('s')).to.be.within(90, 100);
    });

    it('accepts JSON bodies', async function () {
      await importOk('SET k v', { json: true });
      expect(await redis.get('k')).to.equal('v');
    });

    it('reads quotes and escapes like redis-cli', async function () {
      await importOk(
        [
          `SET dq "a b \\"c\\" \\\\ \\n\\t\\x41\\xff"`,
          `SET sq 'it\\'s "x" \\n'`,
          `SET plain a"b c"d`,
          `   SET   spaces   x   `,
          `set lower v`,
          `SET "multi`,
          `line" v`,
          `SET crlf v\r`,
        ].join('\n'),
      );
      expect(await redis.getBuffer('dq')).to.deep.equal(Buffer.from('a b "c" \\ \n\tA\xff', 'latin1'));
      expect(await redis.get('sq')).to.equal(`it's "x" \\n`);
      expect(await redis.get('plain')).to.equal('ab cd');
      expect(await redis.get('spaces')).to.equal('x');
      expect(await redis.get('lower')).to.equal('v');
      expect(await redis.get('multi\nline')).to.equal('v');
      expect(await redis.get('crlf')).to.equal('v');
    });

    it('keeps command names inside values as values', async function () {
      // the old import split the text at every "SET " and crashed the server
      await importOk('SET k "RESET me"\nHSET h f "ZADD SADD SET "');
      expect(await redis.get('k')).to.equal('RESET me');
      expect(await redis.hget('h', 'f')).to.equal('ZADD SADD SET ');
    });

    it('imports files written by older versions', async function () {
      const old = await importOk(
        [
          'SET "s" "v"',
          'RPUSH "l" "a"',
          'SADD "set" "m"',
          'ZADD "z" 1.5 "m"',
          'HSET "h" "f" "v"',
          'RESTOREB64 "dump" 0 "AAF4EQC1OpHLUeMKbA=="',
        ].join('\n'),
      );
      expect(old.inserted).to.equal(6);
      expect(await redis.get('dump')).to.equal('x');
    });

    it('keeps existing keys without clear, flushes the database with clear', async function () {
      // the marker key of the test database is flushed too, it is imported again
      const marker = `SET ${MARKER_KEY} x\n`;
      await redis.set('existing', '1');
      await importOk('SET new 1');
      expect(await redis.exists('existing', 'new')).to.equal(2);

      await importOk(marker + 'SET newer 1', { clear: '1' });
      expect(await redis.exists('existing', 'new', 'newer')).to.equal(1);

      await redis.set('existing', '1');
      await importOk(marker + 'SET k v', { clear: true, json: true });
      expect(await redis.exists('existing', 'newer', 'k')).to.equal(1);
    });

    it('imports more lines than one chunk', async function () {
      const lines = Array.from({ length: 2500 }, (_, i) => `RPUSH l ${i}`);
      const report = await importOk(lines.join('\n'));
      expect(report.inserted).to.equal(2500);
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(lines.map((_, i) => String(i)));
    });

    it('ignores empty lines', async function () {
      expect((await importOk('\n\nSET k v\n\n   \n')).inserted).to.equal(1);
    });

    it('does not open a new Redis connection', async function () {
      const before = await clientCount();
      await exportText();
      await exportText({ type: 'dump-base64' });
      await importOk('SET k v');
      expect(await clientCount()).to.equal(before);
    });
  });

  describe('import errors', function () {
    it('reports errors per line and imports the other lines', async function () {
      await redis.set('str', 'v');
      const res = await importData(
        [
          'SET a 1',
          'DEL str',
          'LPUSH str x',
          'SET',
          'RESTOREB64 k 0',
          'RESTOREB64 k 0 "bm90IGEgZHVtcA=="',
          'SET b 2',
        ].join('\n'),
      );
      expect(res.status).to.equal(200);
      expect(res.body.status).to.equal('FAIL');
      expect(res.body.inserted).to.equal(2);
      expect(res.body.errors).to.equal(5);
      expect(res.body.errorMsgs).to.have.length(5);
      expect(res.body.errorMsgs[0]).to.equal('line 2: command "DEL" is not allowed in an import');
      expect(res.body.errorMsgs[1]).to.match(/^line 3: WRONGTYPE/);
      expect(res.body.errorMsgs[2]).to.match(/^line 4: ERR wrong number of arguments/);
      expect(res.body.errorMsgs[3]).to.equal('line 5: RESTOREB64 needs key, ttl and data');
      expect(res.body.errorMsgs[4]).to.match(/^line 6: ERR DUMP payload/);
      expect(await redis.mget('a', 'b', 'str')).to.deep.equal(['1', '2', 'v']);
    });

    it('allows only commands that write data', async function () {
      for (const cmd of ['FLUSHALL', 'CONFIG SET dir /tmp', 'EVAL "return 1" 0', 'GET k', 'hello']) {
        const res = await importData(cmd);
        expect(res.body.errors, cmd).to.equal(1);
        expect(res.body.errorMsgs[0], cmd).to.match(/is not allowed in an import$/);
      }
    });

    it('reports unbalanced quotes, the lines before are imported', async function () {
      const res = await importData('SET a 1\nSET b "2\nSET c 3');
      expect(res.body).to.deep.equal({
        inserted: 1,
        errors: 1,
        errorMsgs: ['line 2: unbalanced quotes'],
        status: 'FAIL',
      });
    });

    it('returns 400 without data', async function () {
      const res = await app.fetch('/tools/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ connection: connId }),
      });
      expect(res.status).to.equal(400);
      expect(await res.json()).to.deep.equal({ inserted: 0, errors: 1, errorMsgs: ['Missing "data"'], status: 'FAIL' });
    });

    it('returns 422 without connection and 404 for an unknown connection', async function () {
      const post = (body) =>
        app.fetch('/tools/import', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      expect((await post({ data: 'SET k v' })).status).to.equal(422);
      expect((await post({ data: 'SET k v', connection: 'R:unknown:1:0' })).status).to.equal(404);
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

    it('refuses imports', async function () {
      const res = await importData('SET k v', { targetApp: readOnlyApp });
      expect(res.status).to.equal(403);
      expect(res.body).to.deep.equal({ status: 'FAIL', message: 'read-only mode' });
      expect(await redis.exists('k')).to.equal(0);
    });

    it('refuses the import form', async function () {
      expect((await readOnlyApp.fetch('/tools/forms/import')).status).to.equal(403);
    });

    it('allows exports', async function () {
      await redis.set('k', 'v');
      const res = await exportData({}, readOnlyApp);
      expect(res.status).to.equal(200);
      expect(res.text).to.include('SET "k" "v"\n');
    });
  });

  describe('forms', function () {
    it('renders the export and import forms with the connections', async function () {
      for (const form of ['export', 'import']) {
        const res = await app.fetch(`/tools/forms/${form}`);
        expect(res.status, form).to.equal(200);
        expect(await res.text(), form).to.include(`value="${connId}"`);
      }
    });
  });
});
