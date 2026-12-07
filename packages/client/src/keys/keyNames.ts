import type { KeyName } from '../api/api.gen';

// Key names are binary-safe: the API sends a name as text if its bytes are valid UTF-8, else as base64 (keyEncoding).
// The tree joins the parts of a name as bytes and encodes the result the same way as the server, so equal names
// are equal KeyNames (and equal ids).

const encoder = new TextEncoder();
// keeps a byte order mark, like the server (Buffer.toString)
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export const ROOT: KeyName = { key: '', keyEncoding: 'utf8' };

export function nameBytes(name: KeyName): Uint8Array {
  if (name.keyEncoding === 'utf8') return encoder.encode(name.key);
  return Uint8Array.from(atob(name.key), (char) => char.charCodeAt(0));
}

/** The name of bytes: text if they are valid UTF-8, else base64 */
export function nameOf(bytes: Uint8Array): KeyName {
  try {
    return { key: decoder.decode(bytes), keyEncoding: 'utf8' };
  } catch {
    return { key: btoa(String.fromCharCode(...bytes)), keyEncoding: 'base64' };
  }
}

/** The name of a prefix followed by a part (a node of the key tree) */
export function joinName(prefix: KeyName, part: KeyName): KeyName {
  if (prefix.keyEncoding === 'utf8' && part.keyEncoding === 'utf8')
    return { key: prefix.key + part.key, keyEncoding: 'utf8' };
  const a = nameBytes(prefix);
  const b = nameBytes(part);
  const joined = new Uint8Array(a.length + b.length);
  joined.set(a);
  joined.set(b, a.length);
  return nameOf(joined);
}

/** true if the name starts with the bytes of the prefix */
export function startsWith(name: KeyName, prefix: KeyName): boolean {
  if (name.keyEncoding === 'utf8' && prefix.keyEncoding === 'utf8') return name.key.startsWith(prefix.key);
  const a = nameBytes(name);
  const b = nameBytes(prefix);
  return b.length <= a.length && b.every((byte, index) => a[index] === byte);
}

/** A unique string of a name, e.g. for ids and keys of React */
export function nameId(name: KeyName): string {
  return `${name.keyEncoding}:${name.key}`;
}

/** The name for the user: the text, or the bytes of a binary name with the not printable ones as \xNN */
export function displayName(name: KeyName): string {
  if (name.keyEncoding === 'utf8') return name.key;
  return Array.from(nameBytes(name), (byte) =>
    byte >= 0x20 && byte < 0x7f && byte !== 0x5c
      ? String.fromCharCode(byte)
      : `\\x${byte.toString(16).padStart(2, '0')}`,
  ).join('');
}
