// Binary-safe strings of the API v3 (see schemas/encoding.ts): bytes ↔ a JSON string with its encoding

import { isUtf8 } from 'node:buffer';
import type { Encoding } from './schemas/index.js';

/** the bytes of a string field of a request */
export function toBytes(text: string, encoding: Encoding): Buffer {
  return Buffer.from(text, encoding === 'base64' ? 'base64' : 'utf8');
}

/** a string field of a response: UTF-8 text if the bytes are valid UTF-8, base64 otherwise */
export function fromBytes(bytes: Buffer): { text: string; encoding: Encoding } {
  return isUtf8(bytes)
    ? { text: bytes.toString('utf8'), encoding: 'utf8' }
    : { text: bytes.toString('base64'), encoding: 'base64' };
}
