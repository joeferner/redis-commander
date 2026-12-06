// Keys are always sent in the body or the query string, never in the url path: reverse proxies decode %2F and
// keys may contain any byte (#393, #454).

import { z } from 'zod';
import { ConnectionId } from './connection.js';
import { Encoding, checkBase64Fields } from './encoding.js';

/** a key of a connection, in requests: keyEncoding may be left out for UTF-8 key names */
export const KeyRef = z
  .object({
    connectionId: ConnectionId,
    key: z.string().meta({ description: 'Name of the key, written as keyEncoding says' }),
    keyEncoding: Encoding.default('utf8'),
  })
  .superRefine(checkBase64Fields('key'))
  .meta({ id: 'KeyRef', description: 'A key of a Redis connection' });
export type KeyRef = z.infer<typeof KeyRef>;
export type KeyRefInput = z.input<typeof KeyRef>;
