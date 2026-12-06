/**
 * Export and import of Redis data (replaces node-redis-dump2).
 *
 * Formats:
 * - "redis": one Redis command per line (SET, RPUSH, SADD, ZADD, HSET, XADD, JSON.SET, PEXPIRE).
 *   Keys of other types are written as RESTOREB64 lines. Arguments are quoted like redis-cli does,
 *   binary data is written as \xHH escapes.
 * - "dump-base64": one `RESTOREB64 "key" <ttl in ms> "<base64 of DUMP>"` line per key.
 * - "json": an object of key name to value, export only. Zsets are written as a list of members,
 *   keys of other types (modules except ReJSON) are left out.
 *
 * The import reads the "redis" and "dump-base64" formats, both may be mixed. Commands are read
 * like redis-cli does, a newline outside quotes ends a command.
 *
 * All Redis commands are sent with upper case names via callBuffer(): this keeps binary data and
 * skips the reply transformers of ioredis and lib/ioredis-stream.ts (they are registered for the
 * lower case names).
 *
 * Commands are read and quoted by parseCommands() and quote() of @redis-commander/shared.
 */

import { parseCommands, quote } from '@redis-commander/shared';
import { Cluster, type Redis } from 'ioredis';

/** an ioredis client or cluster */
type RedisClient = Redis | Cluster;

/** the export formats */
type ExportType = 'redis' | 'dump-base64' | 'json';

/** the result of an import */
interface ImportReport {
  inserted: number;
  errors: number;
  errorMsgs: string[];
}

const EXPORT_TYPES: readonly string[] = ['redis', 'dump-base64', 'json'];

const IMPORT_COMMANDS = new Set([
  'SET',
  'RPUSH',
  'RPUSHX',
  'LPUSH',
  'LPUSHX',
  'LSET',
  'LTRIM',
  'SADD',
  'ZADD',
  'HSET',
  'XADD',
  'JSON.SET',
  'EXPIRE',
  'PEXPIRE',
  'RESTORE',
  'RESTOREB64',
]);

const SCAN_COUNT = 1000;
const IMPORT_CHUNK_SIZE = 1000;
const MAX_ERROR_MESSAGES = 100;

/** a command sent via callBuffer(), its reply with the type T the caller expects */
async function call<T>(redis: RedisClient, command: string, ...args: (string | number | Buffer)[]): Promise<T> {
  return (await redis.callBuffer(command, ...args)) as T;
}

/** @returns the connection itself or the master nodes of a cluster */
function masterNodes(redis: RedisClient): Redis[] {
  return redis instanceof Cluster ? redis.nodes('master') : [redis];
}

function escapeGlob(str: string): string {
  return str.replace(/[*?[\]\\]/g, '\\$&');
}

function pairs<T>(list: T[]): [T, T][] {
  const result: [T, T][] = [];
  for (let i = 0; i < list.length; i += 2) result.push([list[i] as T, list[i + 1] as T]);
  return result;
}

const toStrings = (list: Buffer[]): string[] => list.map((v) => v.toString());

async function dumpLine(redis: RedisClient, key: Buffer): Promise<string | null> {
  const [pttl, dump] = await Promise.all([call<number>(redis, 'PTTL', key), call<Buffer | null>(redis, 'DUMP', key)]);
  if (dump === null) return null;
  return `RESTOREB64 ${quote(key)} ${pttl > 0 ? pttl : 0} "${dump.toString('base64')}"\n`;
}

async function redisLines(redis: RedisClient, key: Buffer): Promise<string | null> {
  const type = (await call<Buffer>(redis, 'TYPE', key)).toString();
  const k = quote(key);
  let lines: string[];
  switch (type) {
    case 'none':
      return null;
    case 'string':
      lines = [`SET ${k} ${quote(await call<Buffer>(redis, 'GET', key))}`];
      break;
    case 'list':
      lines = (await call<Buffer[]>(redis, 'LRANGE', key, 0, -1)).map((v) => `RPUSH ${k} ${quote(v)}`);
      break;
    case 'set':
      lines = (await call<Buffer[]>(redis, 'SMEMBERS', key)).map((m) => `SADD ${k} ${quote(m)}`);
      break;
    case 'zset':
      lines = pairs(await call<Buffer[]>(redis, 'ZRANGE', key, 0, -1, 'WITHSCORES')).map(
        ([member, score]) => `ZADD ${k} ${score.toString()} ${quote(member)}`,
      );
      break;
    case 'hash':
      lines = pairs(await call<Buffer[]>(redis, 'HGETALL', key)).map(([f, v]) => `HSET ${k} ${quote(f)} ${quote(v)}`);
      break;
    case 'stream':
      lines = (await call<[Buffer, Buffer[]][]>(redis, 'XRANGE', key, '-', '+')).map(
        ([id, fields]) => `XADD ${k} ${id.toString()} ${fields.map((f) => quote(f)).join(' ')}`,
      );
      break;
    case 'ReJSON-RL':
      lines = [`JSON.SET ${k} $ ${quote(await call<Buffer>(redis, 'JSON.GET', key))}`];
      break;
    default:
      // module types without a command to write them
      return dumpLine(redis, key);
  }
  const pttl = await call<number>(redis, 'PTTL', key);
  if (pttl > 0) lines.push(`PEXPIRE ${k} ${pttl}`);
  return lines.join('\n') + '\n';
}

async function jsonValue(redis: RedisClient, key: Buffer): Promise<unknown> {
  const type = (await call<Buffer>(redis, 'TYPE', key)).toString();
  switch (type) {
    case 'string':
      return (await call<Buffer | null>(redis, 'GET', key))?.toString();
    case 'list':
      return toStrings(await call<Buffer[]>(redis, 'LRANGE', key, 0, -1));
    case 'set':
      return toStrings(await call<Buffer[]>(redis, 'SMEMBERS', key));
    case 'zset':
      return toStrings(await call<Buffer[]>(redis, 'ZRANGE', key, 0, -1));
    case 'hash':
      return Object.fromEntries(pairs(toStrings(await call<Buffer[]>(redis, 'HGETALL', key))));
    case 'stream':
      return (await call<[Buffer, Buffer[]][]>(redis, 'XRANGE', key, '-', '+')).map(([id, fields]) => ({
        id: id.toString(),
        data: Object.fromEntries(pairs(toStrings(fields))),
      }));
    case 'ReJSON-RL':
      return JSON.parse((await call<Buffer>(redis, 'JSON.GET', key)).toString()) as unknown;
    default:
      return undefined;
  }
}

async function jsonEntry(redis: RedisClient, key: Buffer): Promise<string | null> {
  const value = await jsonValue(redis, key);
  return value === undefined ? null : `${JSON.stringify(key.toString())}:${JSON.stringify(value)}`;
}

const EXPORT_KEY: Record<ExportType, (redis: RedisClient, key: Buffer) => Promise<string | null>> = {
  redis: redisLines,
  'dump-base64': dumpLine,
  json: jsonEntry,
};

/**
 * Export all keys starting with keyPrefix.
 *
 * @param redis ioredis client or cluster
 * @param options
 * @returns chunks of the export, nothing is sent to Redis before the first read
 */
async function* exportData(
  redis: RedisClient,
  { type = 'redis', keyPrefix = '' }: { type?: string; keyPrefix?: string } = {},
): AsyncGenerator<string> {
  if (!EXPORT_TYPES.includes(type)) throw new Error(`Unknown export type "${type}"`);
  const exportKey = EXPORT_KEY[type as ExportType];
  const match = escapeGlob(keyPrefix) + '*';
  let first = true;

  for (const node of masterNodes(redis)) {
    for await (const keys of node.scanBufferStream({ match, count: SCAN_COUNT }) as AsyncIterable<Buffer[]>) {
      const chunks = await Promise.all(keys.map((key) => exportKey(redis, key)));
      for (const chunk of chunks) {
        if (chunk === null) continue; // deleted meanwhile, or not exported
        if (type === 'json') {
          yield (first ? '{' : ',') + chunk;
        } else {
          yield chunk;
        }
        first = false;
      }
    }
  }
  if (type === 'json') yield first ? '{}' : '}';
}

/**
 * Import Redis commands, one per line. Only commands that write data are allowed. Lines with errors
 * are counted and reported, the other lines are still imported.
 *
 * @param redis ioredis client or cluster
 * @param text
 * @param options clear: flush the database before the import
 */
async function importData(
  redis: RedisClient,
  text: string,
  { clear = false }: { clear?: boolean } = {},
): Promise<ImportReport> {
  const commands = parseCommands(text);
  const errors: string[] = [];
  let inserted = 0;

  if (clear) await Promise.all(masterNodes(redis).map((node) => node.flushdb()));

  for (let start = 0; start < commands.length; start += IMPORT_CHUNK_SIZE) {
    const chunk = commands.slice(start, start + IMPORT_CHUNK_SIZE);
    // sent without waiting for each reply, the order of the commands of a key stays the same
    const results = await Promise.allSettled(
      chunk.map(async (cmd) => {
        if (cmd.error) throw new Error(cmd.error);
        // as Buffer (same memory): ioredis sends other Uint8Arrays as text
        const [nameArg, ...args] = (cmd.args ?? []).map((arg) =>
          Buffer.from(arg.buffer, arg.byteOffset, arg.byteLength),
        );
        let name = (nameArg ?? '').toString().toUpperCase();
        if (!IMPORT_COMMANDS.has(name)) throw new Error(`command "${name}" is not allowed in an import`);
        if (name === 'RESTOREB64') {
          if (args.length < 3) throw new Error('RESTOREB64 needs key, ttl and data');
          name = 'RESTORE';
          args[2] = Buffer.from((args[2] as Buffer).toString(), 'base64');
        }
        return redis.callBuffer(name, ...args);
      }),
    );
    results.forEach((result, idx) => {
      if (result.status === 'fulfilled') inserted++;
      else errors.push(`line ${chunk[idx]?.line}: ${(result.reason as Error).message}`);
    });
  }

  return { inserted, errors: errors.length, errorMsgs: errors.slice(0, MAX_ERROR_MESSAGES) };
}

export { EXPORT_TYPES, exportData, importData };
