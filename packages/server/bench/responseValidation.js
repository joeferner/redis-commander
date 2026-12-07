// Benchmark of the response validation of covenix: every JSON response of the API v3 is parsed by the zod schema of
// its @Returns before it is sent. Measures safeParse() of the largest responses the API allows against
// JSON.stringify() (which every response pays), and, with a Redis server, the whole request.
//
//   npm run build:server && node bench/responseValidation.js            schemas only
//   REDIS_TEST_HOST=... node bench/responseValidation.js --e2e          also through HTTP (uses the test database)
//
// Results (2026-12, node 22, zod 4, covenix 0.2.0, local Redis): safeParse() costs 0.3x to 0.8x of JSON.stringify()
// for the paged reads and 1.2x to 1.5x for deeply nested CLI replies; of the whole request it is 0 to 12% for the
// paged reads and up to 18% for a CLI reply of 10000 stream entries. Response validation stays on.

import { performance } from 'node:perf_hooks';
import { startApp } from '../test/helpers/app.js';
import { closeTestRedis, flushTestDb, getTestRedis, redisTestConfig } from '../test/helpers/redis.js';
import {
  HashValue,
  KeyTreePage,
  ListValue,
  RedisReply,
  SetValue,
  StreamValue,
  ZSetValue,
} from '../build/lib/api/schemas/index.js';

/** median duration in ms of fn, after warm-up runs */
function measure(fn, runs = 15) {
  for (let i = 0; i < 3; i++) fn();
  const times = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

const range = (n) => Array.from({ length: n }, (_, i) => i);
const text = (i, len = 20) => `value-${i}-`.padEnd(len, 'x');

/** the responses: largest page of each paged read (count/limit max 10000), CLI replies of growing size */
const cases = [
  {
    name: 'key tree page, 10000 keys',
    schema: KeyTreePage,
    value: {
      nodes: range(10000).map((i) => ({
        name: `key:${i}`,
        nameEncoding: 'utf8',
        folder: false,
        count: 0,
        type: 'hash',
        size: 10,
      })),
      total: 10000,
    },
  },
  {
    name: 'list page, 10000 items',
    schema: ListValue,
    value: {
      type: 'list',
      start: 0,
      items: range(10000).map((i) => ({ value: text(i), valueEncoding: 'utf8' })),
      length: 10000,
    },
  },
  {
    name: 'set part, 10000 members',
    schema: SetValue,
    value: {
      type: 'set',
      cursor: '0',
      members: range(10000).map((i) => ({ member: text(i), memberEncoding: 'utf8' })),
      length: 10000,
    },
  },
  {
    name: 'sorted set page, 10000 members',
    schema: ZSetValue,
    value: {
      type: 'zset',
      start: 0,
      members: range(10000).map((i) => ({ member: text(i), memberEncoding: 'utf8', score: String(i * 1.5) })),
      length: 10000,
    },
  },
  {
    name: 'hash part, 10000 fields',
    schema: HashValue,
    value: {
      type: 'hash',
      cursor: '0',
      fields: range(10000).map((i) => ({
        field: `field-${i}`,
        fieldEncoding: 'utf8',
        value: text(i),
        valueEncoding: 'utf8',
        valueLength: 20,
      })),
      length: 10000,
    },
  },
  {
    name: 'stream page, 10000 entries of 3 fields',
    schema: StreamValue,
    value: {
      type: 'stream',
      entries: range(10000).map((i) => ({
        id: `${1700000000000 + i}-0`,
        fields: range(3).map((f) => ({ name: `f${f}`, nameEncoding: 'utf8', value: text(i), valueEncoding: 'utf8' })),
      })),
      length: 10000,
    },
  },
  ...[10000, 100000, 1000000].map((n) => ({
    name: `CLI reply, array of ${n} strings`,
    schema: RedisReply,
    value: { type: 'array', items: range(n).map((i) => ({ type: 'string', value: text(i), valueEncoding: 'utf8' })) },
    runs: n >= 1000000 ? 5 : 15,
  })),
  {
    name: 'CLI reply, 10000 nested arrays (XRANGE)',
    schema: RedisReply,
    value: {
      type: 'array',
      items: range(10000).map((i) => ({
        type: 'array',
        items: [
          { type: 'string', value: `${i}-0`, valueEncoding: 'utf8' },
          {
            type: 'array',
            items: range(6).map((f) => ({ type: 'string', value: text(f), valueEncoding: 'utf8' })),
          },
        ],
      })),
    },
  },
];

const fmt = (ms) => `${ms.toFixed(1).padStart(8)} ms`;

console.log(`node ${process.version}\n`);
console.log(
  `${'response'.padEnd(42)} ${'JSON size'.padStart(10)} ${'stringify'.padStart(11)} ${'safeParse'.padStart(11)}  ratio`,
);
for (const c of cases) {
  const result = c.schema.safeParse(c.value);
  if (!result.success) throw new Error(`${c.name}: invalid test data: ${result.error.message}`);
  const json = JSON.stringify(c.value);
  const stringify = measure(() => JSON.stringify(c.value), c.runs);
  const parse = measure(() => c.schema.safeParse(c.value), c.runs);
  const size = `${(json.length / 1e6).toFixed(2)} MB`;
  console.log(
    `${c.name.padEnd(42)} ${size.padStart(10)} ${fmt(stringify)} ${fmt(parse)}  ${(parse / stringify).toFixed(1)}x`,
  );
}

/** median duration in ms of the async fn, after a warm-up run */
async function measureAsync(fn, runs = 10) {
  await fn();
  const times = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

/** the requests through HTTP against Redis: the whole request (Redis, handler, validation, JSON, HTTP) and the
 *  safeParse() of its response body, the share of the validation
 */
async function endToEnd() {
  const redis = await getTestRedis();
  await flushTestDb();
  const connectionId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;
  const pipeline = redis.pipeline();
  for (const i of range(10000)) pipeline.set(`bench:${i}`, 'x');
  pipeline.rpush('list', ...range(100000).map((i) => text(i)));
  pipeline.hset('hash', Object.fromEntries(range(10000).map((i) => [`field-${i}`, text(i)])));
  for (const i of range(10000)) pipeline.xadd('stream', '*', 'f0', text(i), 'f1', text(i), 'f2', text(i));
  await pipeline.exec();

  const app = await startApp();
  const q = (params) => new URLSearchParams({ connectionId, ...params });
  const requests = [
    [
      'key tree page, 10000 keys',
      KeyTreePage,
      () => app.fetch(`/api/v3/keys/tree?${q({ prefix: 'bench:', limit: '10000' })}`),
    ],
    ['list page, 10000 items', ListValue, () => app.fetch(`/api/v3/lists?${q({ key: 'list', count: '10000' })}`)],
    ['hash part, 10000 fields', HashValue, () => app.fetch(`/api/v3/hashes?${q({ key: 'hash', count: '10000' })}`)],
    [
      'stream page, 10000 entries',
      StreamValue,
      () => app.fetch(`/api/v3/streams?${q({ key: 'stream', count: '10000' })}`),
    ],
    ...[10000, 100000].map((n) => [
      `CLI LRANGE, ${n} strings`,
      RedisReply,
      () =>
        app.fetch('/api/v3/exec', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ connectionId, command: `LRANGE list 0 ${n - 1}` }),
        }),
    ]),
    [
      'CLI XRANGE, 10000 entries',
      RedisReply,
      () =>
        app.fetch('/api/v3/exec', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ connectionId, command: 'XRANGE stream - +' }),
        }),
    ],
  ];
  try {
    console.log(`\n${'request'.padEnd(42)} ${'request'.padStart(11)} ${'safeParse'.padStart(11)}  share`);
    for (const [name, schema, request] of requests) {
      const res = await request();
      if (res.status !== 200) throw new Error(`${name}: status ${res.status}: ${await res.text()}`);
      const body = await res.json();
      const total = await measureAsync(async () => (await request()).arrayBuffer());
      const parse = measure(() => schema.safeParse(body));
      console.log(`${name.padEnd(42)} ${fmt(total)} ${fmt(parse)}  ${((parse / total) * 100).toFixed(0).padStart(4)}%`);
    }
  } finally {
    await app.stop();
    await flushTestDb();
    await closeTestRedis();
  }
}

if (process.argv.includes('--e2e')) await endToEnd();
