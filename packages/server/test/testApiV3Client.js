// The generated client of the API v3 (packages/client/src/api/api.gen.ts, npm run generate:client) against the app:
// it is committed, these tests show it works with the API (paths, query and body encoding, validation, errors)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig } from './helpers/redis.js';

/** the generated client as JavaScript
 *  TODO: import the .ts file (type stripping of node) once it has no parameter properties:
 *  https://github.com/joeferner/covenix/issues/84
 */
async function importClient() {
  const source = await readFile(new URL('../../client/src/api/api.gen.ts', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'es2022' });
  // in the workspace: imports (zod) resolve from its node_modules; not below build/ (in the npm package)
  const dir = new URL('./.generated/', import.meta.url);
  await mkdir(dir, { recursive: true });
  const file = new URL('api.gen.js', dir);
  await writeFile(file, code);
  return import(file.href);
}

const { CovenixClientError, createClient } = await importClient();

const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;

describe('API v3 generated client', function () {
  let app;
  let redis;
  let api;

  beforeAll(async function () {
    redis = await getTestRedis();
    app = await startApp({ args: ['--http-auth-username', 'admin', '--http-auth-password', 'pw'] });
    let token = '';
    api = createClient({ baseUrl: app.baseUrl, headers: { authorization: () => `Bearer ${token}` } });
    ({ bearerToken: token } = await api.auth.signIn({ body: { username: 'admin', password: 'pw' } }));
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(async function () {
    await flushTestDb();
  });

  it('signs in and reads the auth status', async function () {
    expect(await api.auth.getAuthStatus()).to.include({ signInRequired: true, authenticated: true });
  });

  it('reads and changes values, binary ones as base64', async function () {
    await redis.set('s', Buffer.from([0xff]));
    expect(await api.values.getString({ query: { connectionId, key: 's' } })).to.deep.equal({
      type: 'string',
      value: '/w==',
      valueEncoding: 'base64',
    });
    await api.values.setString({ body: { connectionId, key: 's', value: 'new' } });
    expect(await redis.get('s')).to.equal('new');
  });

  it('creates keys and reads their info', async function () {
    const info = await api.keys.createKey({
      body: { connectionId, key: 'z', value: { type: 'zset', members: [{ member: 'm', score: '1.5' }] }, ttl: 100 },
    });
    expect(info).to.include({ key: 'z', type: 'zset', size: 1 });
    expect((await api.values.getZSet({ query: { connectionId, key: 'z' } })).members).to.deep.equal([
      { member: 'm', memberEncoding: 'utf8', score: '1.5' },
    ]);
  });

  it('returns the recursive reply of the CLI', async function () {
    await redis.rpush('l', 'a');
    expect(await api.cli.execCommand({ body: { connectionId, command: 'lrange l 0 -1' } })).to.deep.equal({
      type: 'array',
      items: [{ type: 'string', value: 'a', valueEncoding: 'utf8' }],
    });
  });

  it('throws CovenixClientError with the Problem Details, raw() returns the status', async function () {
    const err = await api.values.getString({ query: { connectionId, key: 'missing' } }).catch((e) => e);
    expect(err).to.be.instanceOf(CovenixClientError);
    expect(err.status).to.equal(404);
    expect(err.body).to.include({ status: 404, detail: 'No such key' });
    const res = await api.values.getString.raw({ query: { connectionId, key: 'missing' } });
    expect(res.status).to.equal(404);
  });

  it('downloads the export, uploads an import', async function () {
    await redis.set('k', 'v');
    const blob = await api.importExport.exportKeys({ query: { connectionId, keyPrefix: 'k' } });
    const text = await blob.text();
    expect(text).to.equal('SET "k" "v"\n');
    await flushTestDb();
    const result = await api.importExport.importKeys({
      body: { connectionId, file: new File([text], 'db.redis'), clear: 'false' },
    });
    expect(result).to.deep.equal({ imported: 1, failed: 0, errors: [] });
    expect(await redis.get('k')).to.equal('v');
  });
});
