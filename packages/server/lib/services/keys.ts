/**
 * Keys of all types: type, TTL, rename, delete, search and the key tree.
 */

import { Cluster, type Redis } from 'ioredis';
import type { RedisConnection } from '../types.js';
import { logged } from './logged.js';

/** the type of the key (string, list, set, zset, hash, stream, ReJSON-RL, ...), "none" if it does not exist */
export function getKeyType(redis: RedisConnection, key: string): Promise<string> {
  return logged('getKeyType', redis.type(key));
}

/** the time to live of the key in seconds, -1 without expiry, -2 if the key does not exist */
export function getKeyTTL(redis: RedisConnection, key: string): Promise<number> {
  return redis.ttl(key);
}

/** all keys matching the glob pattern (KEYS, or SCAN with the config key redis.useScan, see lib/cli.ts) */
export function findKeys(redis: RedisConnection, pattern: string): Promise<string[]> {
  return logged('findKeys', redis.keys(pattern));
}

/** deletes the key */
export async function deleteKey(redis: RedisConnection, key: string): Promise<void> {
  await logged('deleteKey', redis.del(key));
}

/** deletes all keys matching the glob pattern */
export async function deleteKeys(redis: RedisConnection, pattern: string): Promise<void> {
  const keys = await findKeys(redis, pattern);
  // at most 10 keys deleted at the same time
  for (let i = 0; i < keys.length; i += 10) {
    await logged('deleteKeys', Promise.all(keys.slice(i, i + 10).map((key) => redis.del(key))));
  }
}

/** renames the key. Without force an existing key with the new name is not replaced.
 *  @return false if the key was not renamed as the new name exists */
export async function renameKey(
  redis: RedisConnection,
  oldKey: string,
  newKey: string,
  force: boolean,
): Promise<boolean> {
  if (force) {
    await logged('renameKey - rename', redis.rename(oldKey, newKey));
    return true;
  }
  const renamed = await logged('renameKey - renamenx', redis.renamenx(oldKey, newKey));
  return renamed !== 0;
}

/** an entry of a level of the key tree: a key, or a folder for all keys sharing the same prefix */
export interface KeyTreeEntry {
  /** the part of the key name after the prefix of this level, ends with the folding char for folders */
  name: string;
  folder: boolean;
  /** number of keys in the folder, 0 for keys */
  count: number;
  /** keys only: the type of the key, undefined if it cannot be read */
  type?: string;
  /** keys only: number of elements of lists, sets, sorted sets and streams */
  size?: number;
}

/** thrown by getKeyTree() if the key names cannot be grouped */
export class KeyTreeError extends Error {}

/** type and number of elements of a key, errors are logged and leave them out */
async function keyDetails(node: Redis, nodeName: string, fullKey: string): Promise<{ type?: string; size?: number }> {
  const details: { type?: string; size?: number } = {};
  let type;
  try {
    type = await node.type(fullKey);
    details.type = type;
  } catch (errType) {
    // log error and assign string for now but do not stop further key scanning
    console.warn(`Got error retrieving key type for ${fullKey} from ${nodeName}: ${String(errType)}`);
    type = 'string';
  }
  // string may be binary too, cannot validate without reading value?
  try {
    if (type === 'list') {
      details.size = await node.llen(fullKey);
    } else if (type === 'set') {
      details.size = await node.scard(fullKey);
    } else if (type === 'zset') {
      details.size = await node.zcard(fullKey);
    } else if (type === 'stream') {
      details.size = await node.xlen(fullKey);
    }
  } catch (errSize) {
    // just ignore size, nothing added than...
    console.warn(`Got error retrieving key size for ${type} ${fullKey} from ${nodeName}: ${String(errSize)}`);
  }
  return details;
}

/** one level of the key tree: the keys matching the pattern grouped by the next part of their name
 *  after prefix (parts separated by the folding char).
 *
 *  @param redis the connection
 *  @param pattern glob pattern of the keys of this level
 *  @param prefix the prefix of this level, the empty string for the top level
 *  @param foldingChar the separator of the parts of key names
 *  @return the entries of this level, not sorted
 */
export async function getKeyTree(
  redis: RedisConnection,
  pattern: string,
  prefix: string,
  foldingChar: string,
): Promise<KeyTreeEntry[]> {
  // for cluster setup need to query all nodes, not only one as for all other...
  const nodes: Redis[] = redis instanceof Cluster ? redis.nodes('master') : [redis];
  const promises = await Promise.allSettled(nodes.map((node) => node.keys(pattern)));
  // especially for cluster special handling needed
  // might have 3 nodes, must iterate result of every node as there might be some follow-up
  // calls to the server (TTL, number of hash keys and similar) for "leaf-keys" within this virtual tree level
  // afterward these lists can be unified to one -> there might be keys from different nodes from different server
  // for the same level:
  // e.g. node 1: /blah: one sub-key group "blub/" and one string "yammy"
  //      node 2: /blah: two sub-key groups "blub/" "blubber/" and one string "yo"
  // must be merged into "/blah" with:
  //      - two sub-key group "blub/" "blubber/"
  //      - two strings "yammy" "yo"
  const entries: KeyTreeEntry[] = [];
  for (let idxNode = 0; idxNode < promises.length; ++idxNode) {
    const result = promises[idxNode];
    const node = nodes[idxNode];
    if (!result || !node) continue;
    const nodeName = `${node.options.host}:${node.options.port}`;
    if (result.status === 'rejected') {
      console.error(`getKeys failed for "${prefix}" on node ${idxNode} (${nodeName})`, result.reason);
      throw result.reason;
    }
    console.log(`found ${result.value.length} keys for "${prefix}" on node ${idxNode} (${nodeName})`);

    const lookup: Record<string, KeyTreeEntry & { fullKey: string }> = {};
    const reducedKeys: (KeyTreeEntry & { fullKey: string })[] = [];

    try {
      result.value.forEach(function (fullKey) {
        const key = prefix ? fullKey.substring(prefix.length) : fullKey;
        const parts = key.split(foldingChar);
        let firstPart = '';

        // attn: key may begin with folding char - then add string after folding char too
        // otherwise will get endless loop with ui
        // distinguish between entire key starting with folding char and subkey having multiple
        // folding chars next to each other (e.g. :main vs main::sub)
        if (key.startsWith(foldingChar) && !prefix) {
          parts.shift(); // remove empty first entry due to key starting with folding char
          firstPart = foldingChar;
        }
        firstPart += parts[0];
        if (parts.length > 1) {
          firstPart += foldingChar;
        }

        const known = lookup[firstPart];
        if (known && Object.hasOwn(lookup, firstPart)) {
          known.count++;
        } else {
          const entry = { name: firstPart, folder: parts.length !== 1, count: parts.length === 1 ? 0 : 1, fullKey };
          lookup[firstPart] = entry;
          reducedKeys.push(entry);
        }
      });
    } catch (e) {
      // KEYS answers "QUEUED" after a MULTI on this connection
      throw new KeyTreeError(e instanceof Error ? e.message : String(e), { cause: e });
    }

    for (const { fullKey, ...entry } of reducedKeys) {
      // add additional information for non-folders / full keys
      if (!entry.folder) {
        Object.assign(entry, await keyDetails(node, nodeName, fullKey));
      }

      // all data from first node are directly copied, all additional nodes must check if
      // this "folder" is already known and needs to be merged into result
      const folder = idxNode > 0 && entry.count !== 0 ? entries.find((item) => item.name === entry.name) : undefined;
      if (folder) {
        folder.count += entry.count;
      } else {
        entries.push(entry);
      }
    }
  }
  return entries;
}
