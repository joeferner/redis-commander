/**
 * Keys of type set.
 */

import type { RedisConnection } from '../types.js';
import { execMulti } from './keyBytes.js';
import { logged } from './logged.js';

/** all members of the set */
export function getSetMembers(redis: RedisConnection, key: string): Promise<string[]> {
  return logged('getSetMembers', redis.smembers(key));
}

/** adds the member to the set, creates the set if needed */
export async function addSetMember(redis: RedisConnection, key: string, member: string): Promise<void> {
  await logged('addSetMember', redis.sadd(key, member));
}

/** removes the member from the set */
export async function removeSetMember(redis: RedisConnection, key: string, member: string): Promise<void> {
  await logged('removeSetMember', redis.srem(key, member));
}

/** replaces a member of the set with another one */
export async function replaceSetMember(
  redis: RedisConnection,
  key: string,
  oldMember: string,
  newMember: string,
): Promise<void> {
  // add the new member first and remove the old one only afterwards, so the old member is
  // kept if the new one cannot be added
  await logged('replaceSetMember - sadd', redis.sadd(key, newMember));
  if (newMember !== oldMember) {
    await logged('replaceSetMember - srem', redis.srem(key, oldMember));
  }
}

/** a part of a set as bytes read by SSCAN, and the number of members of the whole set */
export interface SetPageBytes {
  /** "0" if there is nothing more to read */
  cursor: string;
  members: Buffer[];
  length: number;
}

/** a part of the set: one SSCAN step with the count hint (Redis may return more or fewer members) */
export async function scanSetBytes(
  redis: RedisConnection,
  key: Buffer,
  cursor: string,
  count: number,
): Promise<SetPageBytes> {
  const [[next, members], length] = await Promise.all([
    redis.sscanBuffer(key, cursor, 'COUNT', count),
    redis.scard(key),
  ]);
  return { cursor: next.toString(), members, length };
}

/** true if the member is in the set */
export async function isSetMember(redis: RedisConnection, key: Buffer, member: Buffer): Promise<boolean> {
  return (await redis.sismember(key, member)) === 1;
}

/** adds the member, false if it is a member already */
export async function addSetMemberBytes(redis: RedisConnection, key: Buffer, member: Buffer): Promise<boolean> {
  return (await redis.sadd(key, member)) === 1;
}

/** removes the member, false if it is not a member */
export async function removeSetMemberBytes(redis: RedisConnection, key: Buffer, member: Buffer): Promise<boolean> {
  return (await redis.srem(key, member)) === 1;
}

/** replaces the member with the new one in one transaction */
export async function replaceSetMemberBytes(
  redis: RedisConnection,
  key: Buffer,
  member: Buffer,
  newMember: Buffer,
): Promise<void> {
  await execMulti(redis.multi().sadd(key, newMember).srem(key, member));
}
