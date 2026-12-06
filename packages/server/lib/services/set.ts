/**
 * Keys of type set.
 */

import type { RedisConnection } from '../types.js';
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
