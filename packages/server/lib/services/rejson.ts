/**
 * Keys of the RedisJSON module (type ReJSON-RL).
 */

import type { RedisConnection } from '../types.js';
import { logged } from './logged.js';

/** the JSON document of the key as text */
export function getJson(redis: RedisConnection, key: string): Promise<unknown> {
  return logged('getJson', redis.call('JSON.GET', key));
}

/** replaces the JSON document of the key, value is the document as text */
export async function setJson(redis: RedisConnection, key: string, value: string): Promise<void> {
  await logged('setJson', redis.call('JSON.SET', key, '.', value));
}

/** the JSON document of the key as text, null if the key does not exist */
export async function getJsonText(redis: RedisConnection, key: Buffer): Promise<string | null> {
  // a bulk string reply: the document as text
  const reply = (await redis.call('JSON.GET', key)) as string | null;
  return reply;
}

/** replaces the JSON document of an existing key (value as text), false if the key does not exist */
export async function replaceJson(redis: RedisConnection, key: Buffer, value: string): Promise<boolean> {
  return (await redis.call('JSON.SET', key, '$', value, 'XX')) === 'OK';
}
