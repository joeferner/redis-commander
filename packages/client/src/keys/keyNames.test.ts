import { describe, expect, it } from 'vitest';
import { displayName, joinName, nameBytes, nameId, nameOf, startsWith } from './keyNames';

const utf8 = (key: string) => ({ key, keyEncoding: 'utf8' as const });
const base64 = (bytes: number[]) => ({ key: btoa(String.fromCharCode(...bytes)), keyEncoding: 'base64' as const });

describe('key names', () => {
  it('are text if the bytes are UTF-8, else base64, like the server', () => {
    expect(nameOf(new TextEncoder().encode('user:ä'))).toEqual(utf8('user:ä'));
    expect(nameOf(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]))).toEqual(utf8('﻿a'));
    expect(nameOf(Uint8Array.from([0x61, 0xff]))).toEqual(base64([0x61, 0xff]));
    expect(nameBytes(base64([0x61, 0xff]))).toEqual(Uint8Array.from([0x61, 0xff]));
  });

  it('join as bytes', () => {
    expect(joinName(utf8('a:'), utf8('b'))).toEqual(utf8('a:b'));
    expect(joinName(utf8('a:'), base64([0xff]))).toEqual(base64([0x61, 0x3a, 0xff]));
    // two halves of one UTF-8 character make text again
    expect(joinName(base64([0xc3]), base64([0xa4]))).toEqual(utf8('ä'));
  });

  it('compare prefixes as bytes', () => {
    expect(startsWith(utf8('a:b'), utf8('a:'))).toBe(true);
    expect(startsWith(base64([0x61, 0x3a, 0xff]), utf8('a:'))).toBe(true);
    expect(startsWith(utf8('a:b'), base64([0x61, 0xff]))).toBe(false);
    expect(nameId(utf8('a'))).not.toBe(nameId(base64([0x61])));
  });

  it('show binary names with escapes', () => {
    expect(displayName(utf8('a\\b'))).toBe('a\\b');
    expect(displayName(base64([0x61, 0x00, 0x5c, 0xff]))).toBe('a\\x00\\x5c\\xff');
  });
});
