/**
 * Keys of type stream. Entries can only be added and removed, Redis has no command to change one.
 */

import type { RedisConnection } from '../types.js';
import { logged } from './logged.js';

/** an entry of a stream: its id and its fields with their values in their order (names can repeat) */
export interface StreamEntry {
  id: string;
  fields: [string, string][];
}

/** a part of a stream and the number of entries of the whole stream */
export interface StreamPage {
  entries: StreamEntry[];
  /** 0 if the number of entries cannot be read */
  length: number;
}

/** count entries of the stream starting with the id start ("-" for the first entry) */
export async function getStreamPage(
  redis: RedisConnection,
  key: string,
  start: string,
  count: number,
): Promise<StreamPage> {
  // upper case: skips the reply transformer of lib/ioredis-stream.ts, entries as [id, [field, value, ...]]
  const result = (await logged('getStreamPage - xrange', redis.call('XRANGE', [key, start, '+', 'COUNT', count]))) as [
    string,
    string[],
  ][];
  const entries = result.map(([id, flat]): StreamEntry => {
    const fields: [string, string][] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      fields.push([flat[i] ?? '', flat[i + 1] ?? '']);
    }
    return { id, fields };
  });
  let length = 0;
  try {
    length = await redis.xlen(key);
  } catch (errLen) {
    console.error('getStreamPage - xlen', errLen);
  }
  return { entries, length };
}

/** adds an entry with the id ("*" to let Redis choose one), creates the stream if needed */
export async function addStreamEntry(
  redis: RedisConnection,
  key: string,
  id: string,
  fields: [string, string][],
): Promise<void> {
  await logged('addStreamEntry', redis.xadd(key, id, ...fields.flat()));
}

/** removes the entry with the id */
export async function removeStreamEntry(redis: RedisConnection, key: string, id: string): Promise<void> {
  /* WARNING:
   * InRedis 5.0.4, deleting the latest key screws up XREAD clients!
   * See this thread:
   * https://stackoverflow.com/questions/55497990/redis-streams-inconsistent-behavior-of-blocking-xread-after-xdel
   *
   * Posible solution: use a LUA script to check if we're deleting the latest and call XSETID in an atomic delete call?
   */
  await logged('removeStreamEntry', redis.xdel(key, id));
}
