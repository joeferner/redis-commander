// Requests reading and changing the values of keys, per Redis type. The key is in the body or the query string (never
// in the url path). Query schemas are unnamed: covenix documents no parameters of a named @Query schema.
// TODO: name them once fixed: https://github.com/joeferner/covenix/issues/64

import { z } from 'zod';
import { Encoding, checkBase64Fields } from './encoding.js';
import { keyRefShape as keyFields } from './key.js';
import { ZSetScore } from './values.js';

/** a binary-safe string field `name` of a request with its `${name}Encoding` field, UTF-8 if left out */
function binaryInput<N extends string>(name: N, description: string) {
  return {
    [name]: z.string().meta({ description: `${description}, written as ${name}Encoding says` }),
    [`${name}Encoding`]: Encoding.default('utf8'),
  } as { [K in N]: z.ZodString } & { [K in `${N}Encoding`]: z.ZodDefault<typeof Encoding> };
}

// query strings are not coerced by covenix
const start = z.coerce.number().int().min(0).default(0).meta({ description: 'Index of the first element to read' });
const count = z.coerce
  .number()
  .int()
  .min(1)
  .max(10000)
  .default(100)
  .meta({ description: 'Number of elements to read' });
const INDEX_DESCRIPTION = 'Index of the element, negative counts from the end (-1 is the last)';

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

/** a part of a list or a sorted set, by index */
export const RangeQuery = z.object({ ...keyFields, start, count }).superRefine(checkBase64Fields('key'));
export type RangeQuery = z.infer<typeof RangeQuery>;

/** a part of a set, by SSCAN cursor */
export const ScanQuery = z
  .object({
    ...keyFields,
    cursor: z
      .string()
      .regex(/^\d+$/)
      .default('0')
      .meta({ description: 'Cursor returned by the previous part, "0" for the first part' }),
    count: count.meta({ description: 'Number of members to read, a hint: Redis may return more or fewer' }),
  })
  .superRefine(checkBase64Fields('key'));
export type ScanQuery = z.infer<typeof ScanQuery>;

/** an element of a list, by index */
export const ListItemQuery = z
  .object({ ...keyFields, index: z.coerce.number().int().meta({ description: INDEX_DESCRIPTION }) })
  .superRefine(checkBase64Fields('key'));
export type ListItemQuery = z.infer<typeof ListItemQuery>;

/** a member of a set or a sorted set */
export const MemberQuery = z
  .object({ ...keyFields, ...binaryInput('member', 'The member') })
  .superRefine(checkBase64Fields('key', 'member'));
export type MemberQuery = z.infer<typeof MemberQuery>;

/** adds an element at the head or the tail of a list */
export const AddListItemRequest = z
  .object({
    ...keyFields,
    ...binaryInput('value', 'The element'),
    position: z.enum(['head', 'tail']).default('tail').meta({ description: 'Add at the head or the tail' }),
  })
  .superRefine(checkBase64Fields('key', 'value'))
  .meta({ id: 'AddListItemRequest' });
export type AddListItemRequest = z.infer<typeof AddListItemRequest>;

/** replaces the element at an index of a list */
export const SetListItemRequest = z
  .object({
    ...keyFields,
    index: z.number().int().meta({ description: INDEX_DESCRIPTION }),
    ...binaryInput('value', 'The new element'),
  })
  .superRefine(checkBase64Fields('key', 'value'))
  .meta({ id: 'SetListItemRequest' });
export type SetListItemRequest = z.infer<typeof SetListItemRequest>;

/** adds a member to a set */
export const AddSetMemberRequest = z
  .object({ ...keyFields, ...binaryInput('member', 'The member') })
  .superRefine(checkBase64Fields('key', 'member'))
  .meta({ id: 'AddSetMemberRequest' });
export type AddSetMemberRequest = z.infer<typeof AddSetMemberRequest>;

/** replaces a member of a set */
export const ReplaceSetMemberRequest = z
  .object({ ...keyFields, ...binaryInput('member', 'The member'), ...binaryInput('newMember', 'The new member') })
  .superRefine(checkBase64Fields('key', 'member', 'newMember'))
  .meta({ id: 'ReplaceSetMemberRequest' });
export type ReplaceSetMemberRequest = z.infer<typeof ReplaceSetMemberRequest>;

/** adds a member to a sorted set */
export const AddZSetMemberRequest = z
  .object({ ...keyFields, ...binaryInput('member', 'The member'), score: ZSetScore })
  .superRefine(checkBase64Fields('key', 'member'))
  .meta({ id: 'AddZSetMemberRequest' });
export type AddZSetMemberRequest = z.infer<typeof AddZSetMemberRequest>;

/** changes the score of a member of a sorted set, and optionally the member */
export const UpdateZSetMemberRequest = z
  .object({
    ...keyFields,
    ...binaryInput('member', 'The member'),
    newMember: z
      .string()
      .optional()
      .meta({ description: 'The new member, written as newMemberEncoding says; left out to keep the member' }),
    newMemberEncoding: Encoding.default('utf8'),
    score: ZSetScore.meta({ description: 'The new score' }),
  })
  .superRefine(checkBase64Fields('key', 'member', 'newMember'))
  .meta({ id: 'UpdateZSetMemberRequest' });
export type UpdateZSetMemberRequest = z.infer<typeof UpdateZSetMemberRequest>;
