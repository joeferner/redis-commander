// The CLI: a command line and the reply of Redis as a tree

import { z } from 'zod';
import { ConnectionId } from './connection.js';
import { Encoding } from './encoding.js';

/** runs a command line of the CLI */
export const ExecRequest = z
  .object({
    connectionId: ConnectionId,
    command: z
      .string()
      .trim()
      .min(1)
      .meta({ description: 'The command line, words separated by spaces, quoted with " or \' like redis-cli does' }),
  })
  .meta({ id: 'ExecRequest' });
export type ExecRequest = z.infer<typeof ExecRequest>;

/** a reply of Redis */
export type RedisReply =
  | { type: 'string'; value: string; valueEncoding: Encoding }
  | { type: 'integer'; value: number }
  | { type: 'nil' }
  | { type: 'error'; message: string }
  | { type: 'array'; items: RedisReply[] };

// TODO: the document has no definition of RedisReply (a self $ref) until fixed, a recursive schema is a case of it:
// https://github.com/joeferner/covenix/issues/60
export const RedisReply: z.ZodType<RedisReply> = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('string'),
        value: z.string().meta({ description: 'A bulk or status reply, written as valueEncoding says' }),
        valueEncoding: Encoding,
      })
      .meta({ description: 'A bulk or status reply' }),
    z.object({ type: z.literal('integer'), value: z.number().int() }).meta({ description: 'An integer reply' }),
    z.object({ type: z.literal('nil') }).meta({ description: 'A nil reply (no value)' }),
    z
      .object({ type: z.literal('error'), message: z.string() })
      .meta({ description: 'An error reply of Redis, e.g. an unknown command or a wrong number of arguments' }),
    z
      .object({
        type: z.literal('array'),
        get items(): z.ZodArray<z.ZodType<RedisReply>> {
          return z.array(RedisReply);
        },
      })
      .meta({ description: 'An array reply, its items are replies' }),
  ])
  .meta({ id: 'RedisReply', description: 'The reply of Redis to a command' });
