/**
 * Keys of type hash.
 */

import type { RedisConnection } from '../types.js';
import { execMulti } from './keyBytes.js';
import { logged } from './logged.js';

/** fields of a hash with their values, null for values not read as they are too large */
export type HashFields = Record<string, string | null>;

// redis script to check the size of a hash field before retrieving it.
const checkAndHGetScript = `
local function checkAndGet(k, f)
  local vlen=redis.call('hstrlen', k, f)
  if (vlen > 0 and vlen < tonumber(ARGV[1])) then
    return {vlen, redis.call('hget', k, f)}
  else
    return {vlen, nil}
  end
end
return {(checkAndGet(KEYS[1], KEYS[2]))}
`;

/** length and value (if shorter than maxFieldSize) of a hash field */
async function sizeLimitedField(
  redis: RedisConnection,
  key: string,
  field: string,
  maxFieldSize: number,
): Promise<[number, string | null] | undefined> {
  const data = await logged('getHashField', redis.eval(checkAndHGetScript, 2, key, field, maxFieldSize));
  // the script returns [[valueLength, value?]]
  return (data as [number, string | null][])[0];
}

/** all fields of the hash with their values. With maxFieldSize > 0 values of this size or larger
 *  are not read, their value is null (loaded on request with getHashField()).
 *  Undefined if the size of a field cannot be read. */
export async function getHashFields(
  redis: RedisConnection,
  key: string,
  maxFieldSize: number,
): Promise<HashFields | undefined> {
  if (maxFieldSize <= 0) {
    return logged('getHashFields', redis.hgetall(key));
  }
  const fieldNames = await logged('getHashFields - hkeys', redis.hkeys(key));
  const fieldsAndValues: HashFields = {};
  for (const fieldName of fieldNames) {
    const result = await sizeLimitedField(redis, key, fieldName, maxFieldSize);
    if (!result) return undefined;
    // if the strlen > 0 and the result value is undefined then we want to return an explicit
    // null value, so it can be interpreted as a deferred lookup value
    fieldsAndValues[fieldName] = result[0] < maxFieldSize ? result[1] : null;
  }
  return fieldsAndValues;
}

/** the value of one field of the hash, null if the field does not exist */
export function getHashField(redis: RedisConnection, key: string, field: string): Promise<string | null> {
  return logged('getHashField', redis.hget(key, field));
}

/** sets the value of the field, creates the field and the hash if needed; true if the field was added */
export async function setHashField(
  redis: RedisConnection,
  key: string,
  field: string,
  value: string,
): Promise<boolean> {
  const added = await logged('setHashField', redis.hset(key, field, value));
  return added !== 0;
}

/** removes the field from the hash */
export async function removeHashField(redis: RedisConnection, key: string, field: string): Promise<void> {
  await logged('removeHashField', redis.hdel(key, field));
}

/** a field of a hash as bytes; value left out if it is not shorter than the size limit */
export interface HashFieldBytes {
  field: Buffer;
  value?: Buffer;
  valueLength: number;
}

/** a part of a hash read by HSCAN, and the number of fields of the whole hash */
export interface HashPageBytes {
  /** "0" if there is nothing more to read */
  cursor: string;
  fields: HashFieldBytes[];
  length: number;
}

/** a part of the hash: one HSCAN step with the count hint (Redis may return more or fewer fields).
 *  With maxFieldSize > 0 values of this size or larger are left out (read with getHashFieldBytes).
 */
export async function scanHashBytes(
  redis: RedisConnection,
  key: Buffer,
  cursor: string,
  count: number,
  maxFieldSize: number,
): Promise<HashPageBytes> {
  const [[next, flat], length] = await Promise.all([redis.hscanBuffer(key, cursor, 'COUNT', count), redis.hlen(key)]);
  const fields: HashFieldBytes[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const value = flat[i + 1] as Buffer;
    const entry: HashFieldBytes = { field: flat[i] as Buffer, valueLength: value.length };
    if (maxFieldSize <= 0 || value.length < maxFieldSize) entry.value = value;
    fields.push(entry);
  }
  return { cursor: next.toString(), fields, length };
}

/** the value of a field as bytes, null if the field does not exist */
export function getHashFieldBytes(redis: RedisConnection, key: Buffer, field: Buffer): Promise<Buffer | null> {
  return redis.hgetBuffer(key, field);
}

/** true if the hash has the field */
export async function hasHashField(redis: RedisConnection, key: Buffer, field: Buffer): Promise<boolean> {
  return (await redis.hexists(key, field)) === 1;
}

/** adds the field, false if it exists (its value is not changed) */
export async function addHashFieldBytes(
  redis: RedisConnection,
  key: Buffer,
  field: Buffer,
  value: Buffer,
): Promise<boolean> {
  return (await redis.hsetnx(key, field, value)) === 1;
}

/** sets the value of the field */
export async function setHashFieldBytes(
  redis: RedisConnection,
  key: Buffer,
  field: Buffer,
  value: Buffer,
): Promise<void> {
  await redis.hset(key, field, value);
}

/** replaces the field with the new one with the value, in one transaction */
export async function replaceHashFieldBytes(
  redis: RedisConnection,
  key: Buffer,
  field: Buffer,
  newField: Buffer,
  value: Buffer,
): Promise<void> {
  await execMulti(redis.multi().hset(key, newField, value).hdel(key, field));
}

/** removes the field, false if it does not exist */
export async function removeHashFieldBytes(redis: RedisConnection, key: Buffer, field: Buffer): Promise<boolean> {
  return (await redis.hdel(key, field)) === 1;
}
