/**
 * Keys of type list.
 */

import { randomBytes } from 'node:crypto';
import type { RedisConnection } from '../types.js';
import { execMulti } from './keyBytes.js';
import { logged } from './logged.js';

/** value set at the index of an element before all elements with this value are removed */
const REMOVED_MARKER = 'REDISCOMMANDERTOMBSTONE';

/** a part of a list and the length of the whole list */
export interface ListPage {
  /** the elements from the start index on */
  items: string[];
  length: number;
}

/** count elements of the list starting at index start */
export async function getListPage(
  redis: RedisConnection,
  key: string,
  start: number,
  count: number,
): Promise<ListPage> {
  const items = await logged('getListPage', redis.lrange(key, start, start + count - 1));
  const length = await logged('getListPage', redis.llen(key));
  return { items, length };
}

/** adds the value at the start (head) or the end (tail) of the list, creates the list if needed */
export async function pushListValue(
  redis: RedisConnection,
  key: string,
  value: string,
  end: 'head' | 'tail',
): Promise<void> {
  await logged('pushListValue', end === 'head' ? redis.lpush(key, value) : redis.rpush(key, value));
}

/** replaces the element at the index */
export async function setListValue(
  redis: RedisConnection,
  key: string,
  index: number | string,
  value: string,
): Promise<void> {
  await logged('setListValue', redis.lset(key, index, value));
}

/** removes the element at the index */
export async function removeListValue(redis: RedisConnection, key: string, index: number | string): Promise<void> {
  // Redis can only remove elements by value: first set this index to a marker, then remove the marker,
  // otherwise all list elements with the same value would be removed
  await setListValue(redis, key, index, REMOVED_MARKER);
  await logged('removeListValue', redis.lrem(key, 0, REMOVED_MARKER));
}

/** a part of a list as bytes and the length of the whole list */
export interface ListPageBytes {
  items: Buffer[];
  length: number;
}

/** count elements of the list as bytes starting at index start */
export async function getListPageBytes(
  redis: RedisConnection,
  key: Buffer,
  start: number,
  count: number,
): Promise<ListPageBytes> {
  const [items, length] = await Promise.all([redis.lrangeBuffer(key, start, start + count - 1), redis.llen(key)]);
  return { items, length };
}

/** adds the element at the head or the tail of an existing list, false if the key does not exist */
export async function pushListItem(
  redis: RedisConnection,
  key: Buffer,
  value: Buffer,
  position: 'head' | 'tail',
): Promise<boolean> {
  const length = position === 'head' ? await redis.lpushx(key, value) : await redis.rpushx(key, value);
  return length > 0;
}

/** true for the error of Redis for an index outside of the list */
function isIndexOutOfRange(err: unknown): boolean {
  return err instanceof Error && /index out of range/i.test(err.message);
}

/** replaces the element at the index (negative: from the end), false if there is no element at the index */
export async function setListItem(redis: RedisConnection, key: Buffer, index: number, value: Buffer): Promise<boolean> {
  try {
    await redis.lset(key, index, value);
    return true;
  } catch (err) {
    if (isIndexOutOfRange(err)) return false;
    throw err;
  }
}

/** removes the element at the index (negative: from the end), false if there is no element at the index */
export async function removeListItem(redis: RedisConnection, key: Buffer, index: number): Promise<boolean> {
  // Redis removes elements by value only: the element is replaced by a marker no other element has, then the marker
  // is removed, in one transaction
  const marker = Buffer.concat([Buffer.from('redis-commander-removed:'), randomBytes(16)]);
  try {
    await execMulti(redis.multi().lset(key, index, marker).lrem(key, 1, marker));
    return true;
  } catch (err) {
    if (isIndexOutOfRange(err)) return false;
    throw err;
  }
}
