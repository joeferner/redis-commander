// Binary-safe strings: Redis keys and values are byte strings, JSON only has (Unicode) strings.
// Each such string field x has a sibling field xEncoding: "utf8" if the bytes are valid UTF-8 (sent as is),
// "base64" otherwise. Requests may leave the encoding out for UTF-8.

import { z } from 'zod';

/** how the bytes of a binary-safe string are written in JSON */
export const Encoding = z.enum(['utf8', 'base64']).meta({
  id: 'Encoding',
  description:
    'How the bytes of the string field next to it are written: "utf8" as text, "base64" for bytes that are not valid UTF-8',
});
export type Encoding = z.infer<typeof Encoding>;

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** true if the value is valid (padded, standard alphabet) base64 */
export function isBase64(value: string): boolean {
  return BASE64.test(value);
}

/** adds an issue for each string field whose encoding field says base64 but is not valid base64.
 *  @param fields names of the string fields, each with a field `${name}Encoding`
 */
export function checkBase64Fields(...fields: string[]) {
  return (value: Record<string, unknown>, ctx: z.RefinementCtx): void => {
    for (const field of fields) {
      const data = value[field];
      if (value[`${field}Encoding`] === 'base64' && typeof data === 'string' && !isBase64(data)) {
        ctx.addIssue({ code: 'custom', path: [field], message: `${field} is not valid base64` });
      }
    }
  };
}
