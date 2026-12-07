/**
 * Keys as bytes (Buffer) for the API v3: key names may be any byte string. The key tree, search, type/TTL/size,
 * rename, delete and TTL. The legacy routes use the string based functions of keys.ts.
 */

import config from 'config';
import { Cluster, type ChainableCommander, type Redis } from 'ioredis';
import type { RedisConnection } from '../types.js';

/** escapes the glob characters of SCAN/KEYS patterns (* ? [ ] \), the bytes match themselves */
export function escapeGlob(bytes: Buffer): Buffer {
  const out: number[] = [];
  for (const byte of bytes) {
    // * ? [ \ ]
    if (byte === 0x2a || byte === 0x3f || byte === 0x5b || byte === 0x5c || byte === 0x5d) out.push(0x5c);
    out.push(byte);
  }
  return Buffer.from(out);
}

/** the pattern of all keys starting with the prefix */
export function prefixPattern(prefix: Buffer): Buffer {
  return Buffer.concat([escapeGlob(prefix), Buffer.from('*')]);
}

/** the nodes to scan: the masters of a cluster, the connection itself otherwise */
function nodesOf(redis: RedisConnection): Redis[] {
  return redis instanceof Cluster ? redis.nodes('master') : [redis];
}

/** one SCAN step with a binary pattern (the typings of ioredis allow string patterns only) */
async function scanStep(node: Redis, cursor: string, pattern: Buffer): Promise<[string, Buffer[]]> {
  const count = config.get<number>('redis.scanCount');
  const [next, keys] = (await node.callBuffer('SCAN', cursor, 'MATCH', pattern, 'COUNT', count)) as [Buffer, Buffer[]];
  return [next.toString(), keys];
}

/** all keys of a node matching the pattern: SCAN (config redis.useScan) or KEYS */
async function nodeKeys(node: Redis, pattern: Buffer): Promise<Buffer[]> {
  if (!config.get<boolean>('redis.useScan')) return (await node.callBuffer('KEYS', pattern)) as Buffer[];
  const keys: Buffer[] = [];
  let cursor = '0';
  do {
    const [next, found] = await scanStep(node, cursor, pattern);
    keys.push(...found);
    cursor = next;
  } while (cursor !== '0');
  return keys;
}

/** all keys matching the pattern, of all masters of a cluster; a key is listed once */
export async function findKeys(redis: RedisConnection, pattern: Buffer): Promise<Buffer[]> {
  const perNode = await Promise.all(nodesOf(redis).map((node) => nodeKeys(node, pattern)));
  const seen = new Set<string>();
  const keys: Buffer[] = [];
  for (const key of perNode.flat()) {
    const id = key.toString('latin1');
    if (seen.has(id)) continue;
    seen.add(id);
    keys.push(key);
  }
  return keys;
}

/** keys matching the pattern, at most limit: SCAN stops early. truncated is true if there may be more */
export async function searchKeys(
  redis: RedisConnection,
  pattern: Buffer,
  limit: number,
): Promise<{ keys: Buffer[]; truncated: boolean }> {
  const seen = new Set<string>();
  const keys: Buffer[] = [];
  for (const node of nodesOf(redis)) {
    let cursor = '0';
    do {
      const [next, found] = await scanStep(node, cursor, pattern);
      for (const key of found) {
        const id = key.toString('latin1');
        if (seen.has(id)) continue;
        if (keys.length === limit) return { keys, truncated: true };
        seen.add(id);
        keys.push(key);
      }
      cursor = next;
    } while (cursor !== '0');
  }
  return { keys, truncated: false };
}

/** an entry of a level of the key tree: a key, or a folder for all keys sharing the next part of their name */
export interface KeyTreeLevelEntry {
  /** part of the key name after the prefix, ends with the folding char for folders */
  name: Buffer;
  folder: boolean;
  /** number of keys in the folder, 0 for keys */
  count: number;
}

/** groups the keys of a level by the next part of their name after the prefix, sorted by bytes.
 *  A key starting with the folding char at the top level keeps it in its first part (":a:b" → ":a:"), as the
 *  legacy key tree does.
 */
export function groupKeyTreeLevel(keys: Buffer[], prefix: Buffer, foldingChar: Buffer): KeyTreeLevelEntry[] {
  const groups = new Map<string, KeyTreeLevelEntry>();
  for (const fullKey of keys) {
    if (!fullKey.subarray(0, prefix.length).equals(prefix)) continue;
    const rest = fullKey.subarray(prefix.length);
    const start =
      prefix.length === 0 && rest.subarray(0, foldingChar.length).equals(foldingChar) ? foldingChar.length : 0;
    const sep = foldingChar.length > 0 ? rest.indexOf(foldingChar, start) : -1;
    const folder = sep >= 0;
    const name = folder ? rest.subarray(0, sep + foldingChar.length) : rest;
    // folder names end with the folding char, they differ from the names of keys
    const id = name.toString('latin1');
    const known = groups.get(id);
    if (known) {
      known.count++;
    } else {
      groups.set(id, { name: Buffer.from(name), folder, count: folder ? 1 : 0 });
    }
  }
  return [...groups.values()].sort((a, b) => Buffer.compare(a.name, b.name) || Number(b.folder) - Number(a.folder));
}

/** type of the key (string, list, ..., ReJSON-RL), "none" if it does not exist */
export function keyType(redis: RedisConnection, key: Buffer): Promise<string> {
  return redis.type(key);
}

/** number of elements of lists, sets, sorted sets, hashes and streams; undefined for other types */
export async function keySize(redis: RedisConnection, key: Buffer, type: string): Promise<number | undefined> {
  switch (type) {
    case 'list':
      return redis.llen(key);
    case 'set':
      return redis.scard(key);
    case 'zset':
      return redis.zcard(key);
    case 'hash':
      return redis.hlen(key);
    case 'stream':
      return redis.xlen(key);
    default:
      return undefined;
  }
}

/** type and size of a key of the tree, errors are logged and leave them out */
export async function keyTreeDetails(redis: RedisConnection, key: Buffer): Promise<{ type?: string; size?: number }> {
  const details: { type?: string; size?: number } = {};
  try {
    details.type = await keyType(redis, key);
    const size = await keySize(redis, key, details.type);
    if (size !== undefined) details.size = size;
  } catch (err) {
    console.warn('cannot read the type or size of a key', err);
  }
  return details;
}

/** time to live in seconds, -1 without expiry, -2 if the key does not exist */
export function keyTtl(redis: RedisConnection, key: Buffer): Promise<number> {
  return redis.ttl(key);
}

/** renames the key; without overwrite an existing key with the new name is not replaced.
 *  @return "renamed", "missing" (no key with the old name) or "exists" (the new name exists, no overwrite)
 */
export async function renameKey(
  redis: RedisConnection,
  key: Buffer,
  newKey: Buffer,
  overwrite: boolean,
): Promise<'renamed' | 'missing' | 'exists'> {
  try {
    if (overwrite) {
      await redis.rename(key, newKey);
      return 'renamed';
    }
    return (await redis.renamenx(key, newKey)) === 1 ? 'renamed' : 'exists';
  } catch (err) {
    if (err instanceof Error && /no such key/i.test(err.message)) return 'missing';
    throw err;
  }
}

/** deletes the key, false if it did not exist */
export async function deleteKey(redis: RedisConnection, key: Buffer): Promise<boolean> {
  return (await redis.del(key)) === 1;
}

/** deletes all keys starting with the prefix, returns their number */
export async function deleteKeysWithPrefix(redis: RedisConnection, prefix: Buffer): Promise<number> {
  const keys = await findKeys(redis, prefixPattern(prefix));
  let deleted = 0;
  // one key per DEL: the keys of a cluster may be on different nodes
  for (let i = 0; i < keys.length; i += 100) {
    const counts = await Promise.all(keys.slice(i, i + 100).map((key) => redis.del(key)));
    deleted += counts.reduce((sum, n) => sum + n, 0);
  }
  return deleted;
}

/** sets the time to live in seconds, or removes it (null); false if the key does not exist */
export async function setKeyTtl(redis: RedisConnection, key: Buffer, ttl: number | null): Promise<boolean> {
  if (ttl === null) {
    // PERSIST answers 0 for a missing key and for a key without TTL
    if ((await redis.persist(key)) === 1) return true;
    return (await redis.exists(key)) === 1;
  }
  return (await redis.expire(key, ttl)) === 1;
}

/** the initial value of a new key, as bytes */
export type NewValueBytes =
  | { type: 'string'; value: Buffer }
  | { type: 'list'; items: Buffer[] }
  | { type: 'set'; members: Buffer[] }
  | { type: 'zset'; members: { member: Buffer; score: string }[] }
  | { type: 'hash'; fields: { field: Buffer; value: Buffer }[] }
  | { type: 'stream'; id: string; fields: { name: Buffer; value: Buffer }[] }
  | { type: 'ReJSON-RL'; json: string };

/** creates the key with its value and the optional time to live; false if the key exists */
export async function createKey(
  redis: RedisConnection,
  key: Buffer,
  value: NewValueBytes,
  ttl: number | undefined,
): Promise<boolean> {
  if (value.type === 'string') {
    const reply = ttl ? await redis.set(key, value.value, 'EX', ttl, 'NX') : await redis.set(key, value.value, 'NX');
    return reply === 'OK';
  }
  if (value.type === 'ReJSON-RL') {
    if ((await redis.call('JSON.SET', key, '$', value.json, 'NX')) !== 'OK') return false;
    if (ttl) await redis.expire(key, ttl);
    return true;
  }
  if ((await redis.exists(key)) === 1) return false;
  const multi = redis.multi();
  switch (value.type) {
    case 'list':
      multi.rpush(key, ...value.items);
      break;
    case 'set':
      multi.sadd(key, ...value.members);
      break;
    case 'zset':
      multi.zadd(key, ...value.members.flatMap(({ member, score }) => [score, member]));
      break;
    case 'hash':
      multi.hset(key, ...value.fields.flatMap(({ field, value: v }) => [field, v]));
      break;
    case 'stream':
      multi.xadd(key, value.id, ...value.fields.flatMap(({ name, value: v }) => [name, v]));
      break;
  }
  if (ttl) multi.expire(key, ttl);
  await execMulti(multi);
  return true;
}

/** runs the transaction, throws the first error of its commands; returns the replies */
export async function execMulti(multi: ChainableCommander): Promise<unknown[]> {
  const results = (await multi.exec()) ?? [];
  const failed = results.find(([err]) => err);
  if (failed?.[0]) throw failed[0];
  return results.map(([, reply]) => reply);
}
