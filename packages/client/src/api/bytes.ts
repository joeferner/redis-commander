import type { Encoding } from './api.gen';

// Binary-safe text of the API: names and values are sent as text if their bytes are valid UTF-8, else as base64
// (the Encoding field next to them). The client encodes bytes the same way as the server (lib/api/binary.ts).

const encoder = new TextEncoder();
// keeps a byte order mark, like the server (Buffer.toString)
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The bytes of a text of the API */
export function toBytes(text: string, encoding: Encoding): Uint8Array {
  if (encoding === 'utf8') return encoder.encode(text);
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** The text of bytes for the API: UTF-8 if they are valid UTF-8, else base64 */
export function fromBytes(bytes: Uint8Array): { text: string; encoding: Encoding } {
  try {
    return { text: decoder.decode(bytes), encoding: 'utf8' };
  } catch {
    let binary = '';
    // in chunks: String.fromCharCode takes a limited number of arguments
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return { text: btoa(binary), encoding: 'base64' };
  }
}

/** Bytes for the user: printable ASCII as is, the others as \xNN (and the backslash as \x5c) */
export function escapeBytes(bytes: Uint8Array): string {
  let result = '';
  for (const byte of bytes) {
    result +=
      byte >= 0x20 && byte < 0x7f && byte !== 0x5c
        ? String.fromCharCode(byte)
        : `\\x${byte.toString(16).padStart(2, '0')}`;
  }
  return result;
}
