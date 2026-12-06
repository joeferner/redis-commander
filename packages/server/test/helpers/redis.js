// Redis database used by the integration tests. Configure with env vars, defaults to db 15 on localhost:
//   REDIS_TEST_HOST, REDIS_TEST_PORT, REDIS_TEST_DB
// The database is flushed before each test. To not destroy data by accident, a non-empty database is
// only flushed if it contains the marker key the tests set (i.e. the tests used it before).

import Redis from 'ioredis';

const MARKER_KEY = '__redis_commander_test_db__';

const redisTestConfig = {
  host: process.env.REDIS_TEST_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_TEST_PORT || '6379', 10),
  db: parseInt(process.env.REDIS_TEST_DB || '15', 10),
};

let client = null;

/** ioredis client connected to the test database, shared by all tests of a run */
async function getTestRedis() {
  if (client) return client;
  // RESP2 like the app (lib/util.ts createRedisClient())
  const c = new Redis({
    ...redisTestConfig,
    protocol: 2,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  let lastError = null;
  c.on('error', (e) => (lastError = e));
  try {
    await c.connect();
  } catch (e) {
    c.disconnect();
    throw new Error(
      `Integration tests need a Redis server at ${redisTestConfig.host}:${redisTestConfig.port} ` +
        `(${(lastError || e).message}). ` +
        'Start one with "docker compose run -d --rm --name redis-dev -p 6379:6379 redis" ' +
        '(in the dev container also set REDIS_TEST_HOST=172.17.0.1), or set REDIS_TEST_HOST / REDIS_TEST_PORT.',
      { cause: e },
    );
  }
  client = c;
  return client;
}

/** remove all keys from the test database, refuses to flush a database the tests have not used before */
async function flushTestDb() {
  const redis = await getTestRedis();
  const size = await redis.dbsize();
  if (size > 0 && !(await redis.exists(MARKER_KEY))) {
    throw new Error(
      `Redis db ${redisTestConfig.db} at ${redisTestConfig.host}:${redisTestConfig.port} contains ${size} keys ` +
        'not created by the tests. Refusing to flush it, use another database with REDIS_TEST_DB.',
    );
  }
  await redis.flushdb();
  await redis.set(MARKER_KEY, 'database used by redis-commander tests, flushed before each test');
}

async function closeTestRedis() {
  if (client) {
    await client.quit();
    client = null;
  }
}

export { redisTestConfig, getTestRedis, flushTestDb, closeTestRedis, MARKER_KEY };
