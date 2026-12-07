// API v3 integration tests of the HashController and the StreamController: read in parts, large hash values left
// out, add, change and remove fields and entries, binary values (base64), type checks, read-only mode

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

describe('API v3 hash and stream values', function () {
  let app;
  let redis;

  const query = (params) => new URLSearchParams({ connectionId, ...params });
  const get = async (path, params, target = app) => {
    const res = await target.fetch(`${path}?${query(params)}`);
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

  describe('hashes', function () {
    it('returns all fields in parts by cursor', async function () {
      const fields = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`f${i}`, `v${i}`]));
      await redis.hset('h', fields);
      const seen = {};
      let cursor = '0';
      do {
        const part = await get('/api/v3/hashes', { key: 'h', cursor, count: '50' });
        expect(part.type).to.equal('hash');
        expect(part.length).to.equal(300);
        for (const f of part.fields) seen[f.field] = f.value;
        cursor = part.cursor;
      } while (cursor !== '0');
      expect(seen).to.deep.equal(fields);
    });

    it('returns binary fields and values as base64, with the length of the value', async function () {
      await redis.hset('h', Buffer.from([0xfe]), Buffer.from([0xc3, 0x00]));
      expect((await get('/api/v3/hashes', { key: 'h' })).fields).to.deep.equal([
        { field: '/g==', fieldEncoding: 'base64', value: 'wwA=', valueEncoding: 'base64', valueLength: 2 },
      ]);
    });

    it('leaves out values of ui.maxHashFieldSize bytes or more, they are read one at a time', async function () {
      const limitedApp = await startApp({ args: ['--max-hash-field-size', '5'] });
      try {
        await redis.hset('h', 'small', '1234', 'large', '12345');
        const { fields } = await get('/api/v3/hashes', { key: 'h' }, limitedApp);
        expect(fields.find((f) => f.field === 'small')).to.deep.include({ value: '1234', valueLength: 4 });
        const large = fields.find((f) => f.field === 'large');
        expect(large).to.deep.equal({ field: 'large', fieldEncoding: 'utf8', valueLength: 5 });
        expect(await get('/api/v3/hashes/fields', { key: 'h', field: 'large' }, limitedApp)).to.deep.equal({
          field: 'large',
          fieldEncoding: 'utf8',
          value: '12345',
          valueEncoding: 'utf8',
        });
      } finally {
        await limitedApp.stop();
      }
    });

    it('answers 404 for a missing field', async function () {
      await redis.hset('h', 'f', 'v');
      const res = await app.fetch(`/api/v3/hashes/fields?${query({ key: 'h', field: 'x' })}`);
      expect((await expectProblem(res, 404)).detail).to.equal('No such field');
    });

    it('adds fields, 409 for an existing one (its value is kept)', async function () {
      await redis.hset('h', 'a', '1');
      expect((await send('POST', '/api/v3/hashes/fields', { key: 'h', field: 'b', value: '2' })).status).to.equal(204);
      await expectProblem(await send('POST', '/api/v3/hashes/fields', { key: 'h', field: 'a', value: 'x' }), 409);
      expect(await redis.hgetall('h')).to.deep.equal({ a: '1', b: '2' });
    });

    it('changes the value and the name of a field', async function () {
      await redis.hset('h', 'a', '1', 'b', '2');
      expect((await send('PUT', '/api/v3/hashes/fields', { key: 'h', field: 'a', value: '3' })).status).to.equal(204);
      await send('PUT', '/api/v3/hashes/fields', { key: 'h', field: 'a', newField: 'c', value: '4' });
      expect(await redis.hgetall('h')).to.deep.equal({ b: '2', c: '4' });
      await expectProblem(await send('PUT', '/api/v3/hashes/fields', { key: 'h', field: 'x', value: '1' }), 404);
      const res = await send('PUT', '/api/v3/hashes/fields', { key: 'h', field: 'b', newField: 'c', value: '5' });
      expect((await expectProblem(res, 409)).detail).to.equal('A field with the new name exists');
      expect(await redis.hgetall('h')).to.deep.equal({ b: '2', c: '4' });
    });

    it('removes fields, binary ones as base64', async function () {
      await redis.hset('h', 'a', '1', Buffer.from([0xfe]), '2');
      expect(
        (await del('/api/v3/hashes/fields', { key: 'h', field: '/g==', fieldEncoding: 'base64' })).status,
      ).to.equal(204);
      expect(await redis.hgetall('h')).to.deep.equal({ a: '1' });
      await expectProblem(await del('/api/v3/hashes/fields', { key: 'h', field: 'x' }), 404);
    });

    it('answers 404 for a missing key, 409 for another type', async function () {
      await redis.set('s', 'text');
      await expectProblem(await app.fetch(`/api/v3/hashes?${query({ key: 'missing' })}`), 404);
      await expectProblem(await app.fetch(`/api/v3/hashes?${query({ key: 's' })}`), 409);
      await expectProblem(await send('POST', '/api/v3/hashes/fields', { key: 'missing', field: 'a', value: '1' }), 404);
      expect(await redis.exists('missing')).to.equal(0);
    });
  });

  describe('streams', function () {
    it('returns the entries in parts, oldest first, with the id of the next part', async function () {
      for (let i = 1; i <= 5; i++) await redis.xadd('st', `${i}-0`, 'n', String(i), 'n', 'again');
      const first = await get('/api/v3/streams', { key: 'st', count: '2' });
      expect(first).to.deep.equal({
        type: 'stream',
        entries: [1, 2].map((i) => ({
          id: `${i}-0`,
          fields: [
            { name: 'n', nameEncoding: 'utf8', value: String(i), valueEncoding: 'utf8' },
            { name: 'n', nameEncoding: 'utf8', value: 'again', valueEncoding: 'utf8' },
          ],
        })),
        next: '3-0',
        length: 5,
      });
      const last = await get('/api/v3/streams', { key: 'st', start: '5-0', count: '2' });
      expect(last.entries.map((e) => e.id)).to.deep.equal(['5-0']);
      expect(last).to.not.have.property('next');
    });

    it('adds entries with generated or given ids, binary fields as base64', async function () {
      await redis.xadd('st', '5-0', 'a', '1');
      const res = await send('POST', '/api/v3/streams/entries', {
        key: 'st',
        fields: [{ name: 'b', value: '/g==', valueEncoding: 'base64' }],
      });
      expect(res.status).to.equal(201);
      const { id } = await res.json();
      expect(id).to.match(/^\d+-\d+$/);
      const [[, fields]] = await redis.xrangeBuffer('st', id, id);
      expect(fields[1].equals(Buffer.from([0xfe]))).to.equal(true);
      const given = await send('POST', '/api/v3/streams/entries', {
        key: 'st',
        id: '9999999999999-1',
        fields: [{ name: 'c', value: '3' }],
      });
      expect(await given.json()).to.deep.equal({ id: '9999999999999-1' });
    });

    it('answers 422 for an id not greater than the last one, or without fields', async function () {
      await redis.xadd('st', '5-0', 'a', '1');
      await expectProblem(
        await send('POST', '/api/v3/streams/entries', { key: 'st', id: '4-0', fields: [{ name: 'b', value: '2' }] }),
        422,
      );
      await expectProblem(await send('POST', '/api/v3/streams/entries', { key: 'st', fields: [] }), 422);
      expect(await redis.xlen('st')).to.equal(1);
    });

    it('removes entries', async function () {
      await redis.xadd('st', '1-0', 'a', '1');
      await redis.xadd('st', '2-0', 'a', '2');
      expect((await del('/api/v3/streams/entries', { key: 'st', id: '1-0' })).status).to.equal(204);
      expect((await redis.xrange('st', '-', '+')).map(([id]) => id)).to.deep.equal(['2-0']);
      await expectProblem(await del('/api/v3/streams/entries', { key: 'st', id: '1-0' }), 404);
    });

    it('answers 404 for a missing key, 409 for another type, 400 for an invalid id', async function () {
      await redis.set('s', 'text');
      await expectProblem(await app.fetch(`/api/v3/streams?${query({ key: 'missing' })}`), 404);
      await expectProblem(await app.fetch(`/api/v3/streams?${query({ key: 's' })}`), 409);
      await expectProblem(await app.fetch(`/api/v3/streams?${query({ key: 's', start: 'x' })}`), 400);
      await expectProblem(
        await send('POST', '/api/v3/streams/entries', { key: 'missing', fields: [{ name: 'a', value: '1' }] }),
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
      await redis.hset('h', 'a', '1');
      await redis.xadd('st', '1-0', 'a', '1');
      const writes = [
        send('POST', '/api/v3/hashes/fields', { key: 'h', field: 'b', value: '2' }, readOnlyApp),
        send('PUT', '/api/v3/hashes/fields', { key: 'h', field: 'a', value: '2' }, readOnlyApp),
        del('/api/v3/hashes/fields', { key: 'h', field: 'a' }, readOnlyApp),
        send('POST', '/api/v3/streams/entries', { key: 'st', fields: [{ name: 'b', value: '2' }] }, readOnlyApp),
        del('/api/v3/streams/entries', { key: 'st', id: '1-0' }, readOnlyApp),
      ];
      for (const res of await Promise.all(writes)) await expectProblem(res, 403);
      expect(await redis.hgetall('h')).to.deep.equal({ a: '1' });
      expect(await redis.xlen('st')).to.equal(1);
      await get('/api/v3/hashes', { key: 'h' }, readOnlyApp);
      await get('/api/v3/hashes/fields', { key: 'h', field: 'a' }, readOnlyApp);
      await get('/api/v3/streams', { key: 'st' }, readOnlyApp);
    });
  });
});
