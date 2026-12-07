/**
 * Keys of type string.
 */

import type { RedisConnection } from '../types.js';
import { logged } from './logged.js';

/** the value of the string key, null if the key does not exist */
export function getString(redis: RedisConnection, key: string): Promise<string | null> {
  return logged('getString', redis.get(key));
}

/** sets the value of the string key, creates the key if needed */
export async function setString(redis: RedisConnection, key: string, value: string): Promise<void> {
  await logged('setString', redis.set(key, value));
}

/** the value of the string key as bytes, null if the key does not exist */
export function getStringBytes(redis: RedisConnection, key: Buffer): Promise<Buffer | null> {
  return redis.getBuffer(key);
}

/** replaces the value of the string key, keeps its time to live (KEEPTTL, Redis 6; before: PTTL and PEXPIRE) */
export async function replaceStringBytes(redis: RedisConnection, key: Buffer, value: Buffer): Promise<void> {
  try {
    await redis.set(key, value, 'KEEPTTL');
  } catch (err) {
    if (!(err instanceof Error && /syntax error/i.test(err.message))) throw err;
    const pttl = await redis.pttl(key);
    if (pttl > 0) await redis.set(key, value, 'PX', pttl);
    else await redis.set(key, value);
  }
}
