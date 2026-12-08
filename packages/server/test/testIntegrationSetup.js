// Checks the integration test helpers: app process on a free port, isolated config, clean test database.

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import fs from 'fs';
import { startApp } from './helpers/app.js';
import { getTestRedis, flushTestDb, closeTestRedis, redisTestConfig, MARKER_KEY } from './helpers/redis.js';

describe('integration test setup', function () {
  let app;

  beforeAll(async function () {
    app = await startApp();
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  beforeEach(flushTestDb);

  it('starts the app on a free port with its own config dir', async function () {
    expect(app.port).to.be.above(0);
    expect(fs.existsSync(app.configDir)).to.equal(true);
    const res = await app.fetch('/healthcheck');
    expect(res.status).to.equal(200);
  });

  it('connects to the test database only', async function () {
    const res = await app.fetch('/apiv2/server/info');
    const body = await res.json();
    expect(body.data).to.have.length(1);
    expect(body.data[0]).to.include({ host: redisTestConfig.host, port: redisTestConfig.port, db: redisTestConfig.db });
  });

  it('reads a key written to the test database', async function () {
    const redis = await getTestRedis();
    await redis.set('greeting', 'hello');
    const res = await app.fetch(`/apiv2/key/${encodeURIComponent(await connectionId())}/greeting`);
    const body = await res.json();
    expect(body).to.include({ key: 'greeting', type: 'string', value: 'hello' });
  });

  it('starts each test with an empty database, except for the marker key', async function () {
    const redis = await getTestRedis();
    expect(await redis.keys('*')).to.deep.equal([MARKER_KEY]);
  });

  it('refuses to flush a database with keys not created by the tests', async function () {
    const redis = await getTestRedis();
    await redis.del(MARKER_KEY);
    await redis.set('foreign', 'data');
    let error;
    try {
      await flushTestDb();
    } catch (e) {
      error = e;
    }
    expect(error && error.message).to.match(/Refusing to flush/);
    expect(await redis.get('foreign')).to.equal('data');
    await redis.del('foreign');
  });

  it('stops the app process and removes its config dir', async function () {
    const other = await startApp({ connect: false });
    await other.stop();
    expect(fs.existsSync(other.configDir)).to.equal(false);
    let error;
    try {
      await other.fetch('/');
    } catch (e) {
      error = e;
    }
    expect(error).to.be.instanceOf(Error);
  });

  async function connectionId() {
    const body = await (await app.fetch('/connections')).json();
    return body.connections[0].conId;
  }
});
