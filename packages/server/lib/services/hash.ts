/**
 * Keys of type hash.
 */

import type { RedisConnection } from '../types.js';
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
