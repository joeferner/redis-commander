import { z } from 'zod';
import { Encoding } from './encoding.js';

/** the Redis type of a key: the core types, module types (e.g. "ReJSON-RL") or "none" for a missing key */
export const KeyType = z.string().meta({
  id: 'KeyType',
  description:
    'Redis type of a key as TYPE returns it: string, list, set, zset, hash, stream, a module type like ReJSON-RL, or none',
  examples: ['string', 'hash', 'ReJSON-RL'],
});

/** an entry of one level of the key tree: a key, or a folder for all keys sharing the next part of their name */
export const KeyTreeNode = z
  .object({
    name: z.string().meta({
      description: 'Part of the key name after the prefix of the level, ends with the folding char for folders',
    }),
    nameEncoding: Encoding,
    folder: z.boolean(),
    count: z.number().int().min(0).meta({ description: 'Number of keys in the folder, 0 for keys' }),
    type: KeyType.optional().meta({ description: 'Keys only: the type, left out if it cannot be read' }),
    size: z
      .number()
      .int()
      .min(0)
      .optional()
      .meta({ description: 'Keys only: number of elements of lists, sets, sorted sets and streams' }),
  })
  .meta({ id: 'KeyTreeNode' });
export type KeyTreeNode = z.infer<typeof KeyTreeNode>;
