// Keys are always sent in the body or the query string, never in the url path: reverse proxies decode %2F and
// keys may contain any byte (#393, #454).

import { z } from 'zod';
import { ConnectionId } from './connection.js';
import { Encoding, checkBase64Fields } from './encoding.js';
import { KeyTreeNode, KeyType } from './keyTree.js';
import { NewKeyValue } from './values.js';

/** the fields of a key in requests and queries: keyEncoding may be left out for UTF-8 key names */
export const keyRefShape = {
  connectionId: ConnectionId,
  key: z.string().meta({ description: 'Name of the key, written as keyEncoding says' }),
  keyEncoding: Encoding.default('utf8'),
};

/** a key of a connection, in requests: keyEncoding may be left out for UTF-8 key names */
export const KeyRef = z
  .object(keyRefShape)
  .superRefine(checkBase64Fields('key'))
  .meta({ id: 'KeyRef', description: 'A key of a Redis connection' });
export type KeyRef = z.infer<typeof KeyRef>;

/** KeyRef in the query string: unnamed, covenix documents no parameters of a named @Query schema
 *  TODO: use KeyRef once fixed: https://github.com/joeferner/covenix/issues/64
 */
export const KeyQuery = z.object(keyRefShape).superRefine(checkBase64Fields('key'));
export type KeyRefInput = z.input<typeof KeyRef>;

/** a key name in responses */
export const KeyName = z
  .object({ key: z.string(), keyEncoding: Encoding })
  .meta({ id: 'KeyName', description: 'Name of a key, written as keyEncoding says' });
export type KeyName = z.infer<typeof KeyName>;

/** type, TTL and size of a key */
export const KeyInfo = z
  .object({
    key: z.string(),
    keyEncoding: Encoding,
    type: KeyType,
    ttl: z.number().int().min(-1).meta({ description: 'Time to live in seconds, -1 without expiry' }),
    size: z
      .number()
      .int()
      .min(0)
      .optional()
      .meta({ description: 'Number of elements of lists, sets, sorted sets, hashes and streams' }),
  })
  .meta({ id: 'KeyInfo', description: 'Type, time to live and size of a key' });
export type KeyInfo = z.infer<typeof KeyInfo>;

/** a page of a level of the key tree */
export const KeyTreeQuery = z
  .object({
    connectionId: ConnectionId,
    prefix: z.string().default('').meta({ description: 'Prefix of the level, ends with the folding char; empty: top' }),
    prefixEncoding: Encoding.default('utf8'),
    // query strings are not coerced by covenix
    offset: z.coerce.number().int().min(0).default(0).meta({ description: 'Index of the first entry of the page' }),
    limit: z.coerce.number().int().min(1).max(10000).default(1000).meta({ description: 'Number of entries per page' }),
  })
  .superRefine(checkBase64Fields('prefix'));

/** a level of the key tree */
export const KeyTreePage = z
  .object({
    nodes: z.array(KeyTreeNode).meta({ description: 'Entries of the page, sorted by their bytes' }),
    total: z.number().int().min(0).meta({ description: 'Number of entries of the whole level' }),
  })
  .meta({ id: 'KeyTreePage', description: 'A page of a level of the key tree' });
export type KeyTreePage = z.infer<typeof KeyTreePage>;

/** a search of keys by a glob pattern */
export const KeySearchQuery = z
  .object({
    connectionId: ConnectionId,
    pattern: z.string().min(1).meta({ description: 'Glob pattern of SCAN MATCH, e.g. "user:*"' }),
    patternEncoding: Encoding.default('utf8'),
    limit: z.coerce.number().int().min(1).max(10000).default(100).meta({ description: 'Maximum number of keys' }),
  })
  .superRefine(checkBase64Fields('pattern'));

/** the keys found */
export const KeySearchResult = z
  .object({
    keys: z.array(KeyName),
    truncated: z.boolean().meta({ description: 'true if the limit was reached, there may be more keys' }),
  })
  .meta({ id: 'KeySearchResult', description: 'Keys matching a pattern' });
export type KeySearchResult = z.infer<typeof KeySearchResult>;

/** renames a key */
export const RenameKeyRequest = z
  .object({
    connectionId: ConnectionId,
    key: z.string(),
    keyEncoding: Encoding.default('utf8'),
    newKey: z.string(),
    newKeyEncoding: Encoding.default('utf8'),
    overwrite: z.boolean().default(false).meta({ description: 'Replace an existing key with the new name' }),
  })
  .superRefine(checkBase64Fields('key', 'newKey'))
  .meta({ id: 'RenameKeyRequest' });
export type RenameKeyRequest = z.infer<typeof RenameKeyRequest>;

/** sets or removes the time to live of a key */
export const SetTtlRequest = z
  .object({
    connectionId: ConnectionId,
    key: z.string(),
    keyEncoding: Encoding.default('utf8'),
    ttl: z.number().int().min(1).nullable().meta({ description: 'Time to live in seconds, null to remove the expiry' }),
  })
  .superRefine(checkBase64Fields('key'))
  .meta({ id: 'SetTtlRequest' });
export type SetTtlRequest = z.infer<typeof SetTtlRequest>;

/** deletes all keys starting with a prefix (a branch of the key tree) */
export const DeletePrefixRequest = z
  .object({
    connectionId: ConnectionId,
    prefix: z.string().min(1).meta({ description: 'Prefix of the keys to delete, not empty' }),
    prefixEncoding: Encoding.default('utf8'),
  })
  .superRefine(checkBase64Fields('prefix'))
  .meta({ id: 'DeletePrefixRequest' });
export type DeletePrefixRequest = z.infer<typeof DeletePrefixRequest>;

/** creates a key with its initial value */
export const CreateKeyRequest = z
  .object({
    connectionId: ConnectionId,
    key: z.string(),
    keyEncoding: Encoding.default('utf8'),
    value: NewKeyValue,
    ttl: z.number().int().min(1).optional().meta({ description: 'Time to live in seconds, no expiry if left out' }),
  })
  .superRefine(checkBase64Fields('key'))
  .meta({ id: 'CreateKeyRequest' });
export type CreateKeyRequest = z.infer<typeof CreateKeyRequest>;
