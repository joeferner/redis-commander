// API v3 integration tests of the ExecController: command lines of the CLI, replies of Redis as a tree, read-only
// mode, commands not supported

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

describe('API v3 exec', function () {
  let app;
  let redis;

  const post = (command, target = app, id = connectionId) =>
    target.fetch('/api/v3/exec', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId: id, command }),
    });
  const exec = async (command, target = app) => {
    const res = await post(command, target);
    expect(res.status, `status of ${command}`).to.equal(200);
    return res.json();
  };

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

  it('returns status, bulk, integer and nil replies', async function () {
    expect(await exec('SET greeting "hello world"')).to.deep.equal({
      type: 'string',
      value: 'OK',
      valueEncoding: 'utf8',
    });
    expect(await redis.get('greeting')).to.equal('hello world');
    expect(await exec('get greeting')).to.deep.equal({ type: 'string', value: 'hello world', valueEncoding: 'utf8' });
    expect(await exec('incrby counter 5')).to.deep.equal({ type: 'integer', value: 5 });
    expect(await exec('get missing')).to.deep.equal({ type: 'nil' });
  });

  it('returns binary strings as base64', async function () {
    await redis.set('bin', Buffer.from([0xff, 0x00]));
    expect(await exec('get bin')).to.deep.equal({ type: 'string', value: '/wA=', valueEncoding: 'base64' });
  });

  it('returns nested arrays, stream replies as Redis sends them', async function () {
    await redis.rpush('l', 'a', 'b');
    expect(await exec('lrange l 0 -1')).to.deep.equal({
      type: 'array',
      items: [
        { type: 'string', value: 'a', valueEncoding: 'utf8' },
        { type: 'string', value: 'b', valueEncoding: 'utf8' },
      ],
    });
    await redis.xadd('st', '1-0', 'f', 'v');
    expect(await exec('xrange st - +')).to.deep.equal({
      type: 'array',
      items: [
        {
          type: 'array',
          items: [
            { type: 'string', value: '1-0', valueEncoding: 'utf8' },
            {
              type: 'array',
              items: [
                { type: 'string', value: 'f', valueEncoding: 'utf8' },
                { type: 'string', value: 'v', valueEncoding: 'utf8' },
              ],
            },
          ],
        },
      ],
    });
  });

  it('returns error replies of Redis as replies', async function () {
    const reply = await exec('nosuchcommand a b');
    expect(reply.type).to.equal('error');
    expect(reply.message).to.match(/^ERR unknown command/);
    await redis.set('s', 'x');
    expect((await exec('lpush s a')).message).to.match(/^WRONGTYPE/);
  });

  it('refuses commands not supported with 422', async function () {
    for (const command of ['multi', 'MONITOR']) {
      expect((await expectProblem(await post(command), 422)).detail).to.match(/not supported via web cli$/);
    }
    // the connection still works
    expect(await exec('ping')).to.deep.equal({ type: 'string', value: 'PONG', valueEncoding: 'utf8' });
  });

  it('validates the request, 404 for an unknown connection', async function () {
    await expectProblem(await post('   '), 422);
    await expectProblem(await post('ping', app, 'R:unknown:1:0'), 404);
  });

  it('runs only read commands in read-only mode', async function () {
    const readOnlyApp = await startApp({ args: ['--read-only'] });
    try {
      await redis.set('s', 'x');
      expect((await exec('get s', readOnlyApp)).value).to.equal('x');
      expect((await expectProblem(await post('set s y', readOnlyApp), 403)).detail).to.equal('Command not read-only');
      expect(await redis.get('s')).to.equal('x');
    } finally {
      await readOnlyApp.stop();
    }
  });

  it('requires a session token with http auth', async function () {
    const securedApp = await startApp({ args: ['--http-auth-username', 'admin', '--http-auth-password', 'pw'] });
    try {
      await expectProblem(await post('ping', securedApp), 401);
    } finally {
      await securedApp.stop();
    }
  });
});
