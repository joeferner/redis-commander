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
