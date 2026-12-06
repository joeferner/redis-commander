/**
 * Keys of type list.
 */

import type { RedisConnection } from '../types.js';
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
