/**
 * Keys of type zset (sorted set).
 */

import type { RedisConnection } from '../types.js';
import { execMulti } from './keyBytes.js';
import { logged } from './logged.js';

/** a member of a sorted set with its score as Redis returns it */
export interface ZSetMember {
  value: string;
  score: string;
}

/** a part of a sorted set (highest score first) and the number of members of the whole set */
export interface ZSetPage {
  items: ZSetMember[];
  /** 0 if the number of members cannot be read */
  length: number;
}

/** count members of the sorted set in descending order of their score, starting at index start */
export async function getZSetPage(
  redis: RedisConnection,
  key: string,
  start: number,
  count: number,
): Promise<ZSetPage> {
  const values = await logged('getZSetPage - zrevrange', redis.zrevrange(key, start, start + count - 1, 'WITHSCORES'));
  const items: ZSetMember[] = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    items.push({ value: values[i] ?? '', score: values[i + 1] ?? '' });
  }
  let length = 0;
  try {
    length = await redis.zcount(key, '-inf', '+inf');
  } catch (errCount) {
    console.error('getZSetPage - zcount', errCount);
  }
  return { items, length };
}

/** adds the member with the score or changes its score, creates the sorted set if needed */
export async function addZSetMember(
  redis: RedisConnection,
  key: string,
  score: number | string,
  member: string,
): Promise<void> {
  await logged('addZSetMember', redis.zadd(key, score, member));
}

/** removes the member from the sorted set */
export async function removeZSetMember(redis: RedisConnection, key: string, member: string): Promise<void> {
  await logged('removeZSetMember', redis.zrem(key, member));
}

/** replaces a member of the sorted set with another one with the score given */
export async function replaceZSetMember(
  redis: RedisConnection,
  key: string,
  oldMember: string,
  newMember: string,
  score: number | string,
): Promise<void> {
  // add the new member first and remove the old one only afterwards, so the old member is
  // kept if the new one cannot be added (e.g. invalid score)
  await addZSetMember(redis, key, score, newMember);
  if (newMember !== oldMember) {
    await removeZSetMember(redis, key, oldMember);
  }
}

/** a member of a sorted set as bytes, its score as Redis returns it */
export interface ZSetMemberBytes {
  member: Buffer;
  score: string;
}

/** a part of a sorted set as bytes (highest score first) and the number of members of the whole set */
export interface ZSetPageBytes {
  members: ZSetMemberBytes[];
  length: number;
}

/** count members of the sorted set as bytes, highest score first, starting at index start */
export async function getZSetPageBytes(
  redis: RedisConnection,
  key: Buffer,
  start: number,
  count: number,
): Promise<ZSetPageBytes> {
  const [values, length] = await Promise.all([
    redis.zrevrangeBuffer(key, start, start + count - 1, 'WITHSCORES'),
    redis.zcard(key),
  ]);
  const members: ZSetMemberBytes[] = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    members.push({ member: values[i] as Buffer, score: (values[i + 1] as Buffer).toString() });
  }
  return { members, length };
}

/** the score of the member as Redis returns it, null if it is not a member */
export async function zsetScore(redis: RedisConnection, key: Buffer, member: Buffer): Promise<string | null> {
  return redis.zscore(key, member);
}

/** adds the member with the score, false if it is a member already (its score is not changed) */
export async function addZSetMemberBytes(
  redis: RedisConnection,
  key: Buffer,
  member: Buffer,
  score: string,
): Promise<boolean> {
  return (await redis.zadd(key, 'NX', score, member)) === 1;
}

/** sets the score of an existing member */
export async function setZSetScore(redis: RedisConnection, key: Buffer, member: Buffer, score: string): Promise<void> {
  await redis.zadd(key, 'XX', score, member);
}

/** replaces the member with the new one with the score, in one transaction */
export async function replaceZSetMemberBytes(
  redis: RedisConnection,
  key: Buffer,
  member: Buffer,
  newMember: Buffer,
  score: string,
): Promise<void> {
  await execMulti(redis.multi().zadd(key, score, newMember).zrem(key, member));
}

/** removes the member, false if it is not a member */
export async function removeZSetMemberBytes(redis: RedisConnection, key: Buffer, member: Buffer): Promise<boolean> {
  return (await redis.zrem(key, member)) === 1;
}
