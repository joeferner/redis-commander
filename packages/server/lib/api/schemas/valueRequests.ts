// Requests changing the values of keys, per Redis type. The key is in the body (never in the url path).

import { z } from 'zod';
import { ConnectionId } from './connection.js';
import { Encoding, checkBase64Fields } from './encoding.js';

const keyFields = {
  connectionId: ConnectionId,
  key: z.string().meta({ description: 'Name of the key, written as keyEncoding says' }),
  keyEncoding: Encoding.default('utf8'),
};

/** replaces the value of a string key */
export const SetStringRequest = z
  .object({
    ...keyFields,
    value: z.string().meta({ description: 'The new value, written as valueEncoding says' }),
    valueEncoding: Encoding.default('utf8'),
  })
  .superRefine(checkBase64Fields('key', 'value'))
  .meta({ id: 'SetStringRequest' });
export type SetStringRequest = z.infer<typeof SetStringRequest>;

/** replaces the document of a JSON key (RedisJSON) */
export const SetJsonRequest = z
  .object({
    ...keyFields,
    // TODO: the client generation of covenix fails on z.json(): https://github.com/joeferner/covenix/issues/62
    value: z.json().meta({ description: 'The new JSON document' }),
  })
  .superRefine(checkBase64Fields('key'))
  .meta({ id: 'SetJsonRequest' });
export type SetJsonRequest = z.infer<typeof SetJsonRequest>;
