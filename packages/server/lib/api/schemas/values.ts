// The value of a key per Redis type, as the API returns it. Large types are returned in parts: list and sorted set
// by index, set and hash by SCAN cursor, stream by entry id; `length` is the size of the whole value.

import { z } from 'zod';
import { Encoding, checkBase64Fields } from './encoding.js';

/** a score of a sorted set exactly as Redis returns it (a double, "inf" or "-inf"); a string as JSON numbers cannot
 *  be infinite and to keep all digits
 */
export const ZSetScore = z
  .string()
  .regex(/^(?:[+-]?inf|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/)
  .meta({
    id: 'ZSetScore',
    description: 'Score of a sorted set member as Redis returns it: a number, "inf" or "-inf"',
    examples: ['1.5', '-3', 'inf'],
  });

/** SCAN cursor: "0" if there is nothing more to read */
const Cursor = z.string().regex(/^\d+$/).meta({ description: 'Cursor to read the next part, "0" at the end' });

/** a binary-safe string field `name` with its `${name}Encoding` field */
function binary<N extends string>(name: N, description: string) {
  return {
    [name]: z.string().meta({ description: `${description}, written as ${name}Encoding says` }),
    [`${name}Encoding`]: Encoding,
  } as { [K in N]: z.ZodString } & { [K in `${N}Encoding`]: typeof Encoding };
}

export const StringValue = z
  .object({ type: z.literal('string'), ...binary('value', 'The value') })
  .meta({ id: 'StringValue' });
export type StringValue = z.infer<typeof StringValue>;

export const ListValue = z
  .object({
    type: z.literal('list'),
    start: z.number().int().min(0).meta({ description: 'Index of the first element in items' }),
    items: z.array(z.object({ ...binary('value', 'The element') })),
    length: z.number().int().min(0).meta({ description: 'Number of elements of the whole list' }),
  })
  .meta({ id: 'ListValue' });
export type ListValue = z.infer<typeof ListValue>;

export const SetValue = z
  .object({
    type: z.literal('set'),
    cursor: Cursor,
    members: z.array(z.object({ ...binary('member', 'The member') })),
    length: z.number().int().min(0).meta({ description: 'Number of members of the whole set' }),
  })
  .meta({ id: 'SetValue' });
export type SetValue = z.infer<typeof SetValue>;

export const ZSetValue = z
  .object({
    type: z.literal('zset'),
    start: z.number().int().min(0).meta({ description: 'Index of the first member in members, highest score first' }),
    members: z.array(z.object({ ...binary('member', 'The member'), score: ZSetScore })),
    length: z.number().int().min(0).meta({ description: 'Number of members of the whole sorted set' }),
  })
  .meta({ id: 'ZSetValue' });
export type ZSetValue = z.infer<typeof ZSetValue>;

export const HashValue = z
  .object({
    type: z.literal('hash'),
    cursor: Cursor,
    fields: z.array(
      z.object({
        ...binary('field', 'Name of the field'),
        value: z
          .string()
          .optional()
          .meta({ description: 'The value, written as valueEncoding says; left out if larger than the size limit' }),
        valueEncoding: Encoding.optional(),
        valueLength: z.number().int().min(0).meta({ description: 'Length of the value in bytes' }),
      }),
    ),
    length: z.number().int().min(0).meta({ description: 'Number of fields of the whole hash' }),
  })
  .meta({ id: 'HashValue' });
export type HashValue = z.infer<typeof HashValue>;

/** one field of a hash with its whole value */
export const HashField = z
  .object({ ...binary('field', 'Name of the field'), ...binary('value', 'The value') })
  .meta({ id: 'HashField' });
export type HashField = z.infer<typeof HashField>;

export const StreamEntry = z
  .object({
    id: z
      .string()
      .regex(/^\d+-\d+$/)
      .meta({ examples: ['1700000000000-0'] }),
    fields: z
      .array(z.object({ ...binary('name', 'Name of the field'), ...binary('value', 'The value') }))
      .meta({ description: 'The fields in their order, names can repeat' }),
  })
  .meta({ id: 'StreamEntry' });
export type StreamEntry = z.infer<typeof StreamEntry>;

export const StreamValue = z
  .object({
    type: z.literal('stream'),
    entries: z.array(StreamEntry),
    next: z.string().optional().meta({ description: 'Id to read the next part from, left out at the end' }),
    length: z.number().int().min(0).meta({ description: 'Number of entries of the whole stream' }),
  })
  .meta({ id: 'StreamValue' });
export type StreamValue = z.infer<typeof StreamValue>;

export const ReJsonValue = z
  .object({
    type: z.literal('ReJSON-RL'),
    value: z.json().meta({ description: 'The JSON document' }),
  })
  .meta({ id: 'ReJsonValue' });
export type ReJsonValue = z.infer<typeof ReJsonValue>;

/** the value of a key, by its type */
export const RedisValue = z
  .discriminatedUnion('type', [StringValue, ListValue, SetValue, ZSetValue, HashValue, StreamValue, ReJsonValue])
  .meta({ id: 'RedisValue', description: 'The value of a key, by the Redis type of the key' });
export type RedisValue = z.infer<typeof RedisValue>;

/** a binary-safe string field of a request: the encoding may be left out for UTF-8 */
function binaryInput<N extends string>(name: N, description: string) {
  return {
    [name]: z.string().meta({ description: `${description}, written as ${name}Encoding says` }),
    [`${name}Encoding`]: Encoding.default('utf8'),
  } as { [K in N]: z.ZodString } & { [K in `${N}Encoding`]: z.ZodDefault<typeof Encoding> };
}

/** an object with binary-safe string fields, checked for valid base64 */
function binaryObject<S extends z.ZodRawShape>(shape: S, ...fields: string[]) {
  return z.object(shape).superRefine(checkBase64Fields(...fields));
}

/** id of a new stream entry: "*" generated by Redis, "<ms>-*" with the sequence number generated, or "<ms>-<seq>" */
export const NewStreamEntryId = z
  .string()
  .regex(/^(?:\*|\d+(?:-(?:\d+|\*))?)$/)
  .default('*')
  .meta({ description: 'Id of the entry, "*" for one generated by Redis' });

/** the fields of a new stream entry, names can repeat */
export const NewStreamFields = z
  .array(
    binaryObject(
      { ...binaryInput('name', 'Name of the field'), ...binaryInput('value', 'The value') },
      'name',
      'value',
    ),
  )
  .min(1);

/** the initial value of a new key, by its type */
export const NewKeyValue = z
  .discriminatedUnion('type', [
    binaryObject({ type: z.literal('string'), ...binaryInput('value', 'The value') }, 'value').meta({
      id: 'NewStringValue',
    }),
    z
      .object({
        type: z.literal('list'),
        items: z.array(binaryObject({ ...binaryInput('value', 'The element') }, 'value')).min(1),
      })
      .meta({ id: 'NewListValue' }),
    z
      .object({
        type: z.literal('set'),
        members: z.array(binaryObject({ ...binaryInput('member', 'The member') }, 'member')).min(1),
      })
      .meta({ id: 'NewSetValue' }),
    z
      .object({
        type: z.literal('zset'),
        members: z.array(binaryObject({ ...binaryInput('member', 'The member'), score: ZSetScore }, 'member')).min(1),
      })
      .meta({ id: 'NewZSetValue' }),
    z
      .object({
        type: z.literal('hash'),
        fields: z
          .array(
            binaryObject(
              { ...binaryInput('field', 'Name of the field'), ...binaryInput('value', 'The value') },
              'field',
              'value',
            ),
          )
          .min(1),
      })
      .meta({ id: 'NewHashValue' }),
    z
      .object({
        type: z.literal('stream'),
        id: NewStreamEntryId.meta({ description: 'Id of the first entry, "*" for one generated by Redis' }),
        fields: NewStreamFields,
      })
      .meta({ id: 'NewStreamValue' }),
    // TODO: the client generation of covenix fails on z.json(): https://github.com/joeferner/covenix/issues/62
    z.object({ type: z.literal('ReJSON-RL'), value: z.json() }).meta({ id: 'NewReJsonValue' }),
  ])
  .meta({ id: 'NewKeyValue', description: 'The initial value of a new key, by its type' });
export type NewKeyValue = z.infer<typeof NewKeyValue>;
