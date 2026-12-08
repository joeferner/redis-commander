import { describe, expect, it } from 'vitest';
import { toBytes } from '../../api/bytes';
import { decode, decodeOptions } from './decode';
import { compress } from './testData';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const ascii = (value: string) => new TextEncoder().encode(value);
const hello = new TextEncoder().encode('hello, world');

describe('decode', () => {
  it('decompresses gzip, deflate (zlib) and raw deflate', async () => {
    for (const kind of ['gzip', 'deflate', 'deflate-raw'] as const) {
      const decoded = await decode(await compress(hello, kind), kind);
      expect(text(decoded.bytes)).toBe('hello, world');
      expect(decoded.truncated).toBe(false);
    }
  });

  it('decompresses brotli where the platform has it', async () => {
    if (!decodeOptions().some((option) => option.value === 'brotli')) return;
    // "hello, world" compressed by node:zlib (CompressionStream does not make brotli)
    const decoded = await decode(toBytes('iwWAaGVsbG8sIHdvcmxkAw==', 'base64'), 'brotli');
    expect(text(decoded.bytes)).toBe('hello, world');
  });

  it('stops at the limit (a zip bomb)', async () => {
    // 64 MiB of zeros in about 64 KiB
    const bomb = await compress(new Uint8Array(64 * 1024 * 1024), 'gzip');
    const decoded = await decode(bomb, 'gzip', 100_000);
    expect(decoded.bytes.length).toBe(100_000);
    expect(decoded.truncated).toBe(true);
  });

  it('tells when the bytes are not in the format', async () => {
    await expect(decode(ascii('hello'), 'gzip')).rejects.toThrow('The value is not gzip data, or it is cut off.');
    const cut = (await compress(ascii('x'.repeat(1000)), 'gzip')).subarray(0, 10);
    await expect(decode(cut, 'gzip')).rejects.toThrow('not gzip data');
  });

  it('decodes standard and URL-safe base64, with white space and without padding', async () => {
    expect(text((await decode(ascii('aGVsbG8='), 'base64')).bytes)).toBe('hello');
    expect(text((await decode(ascii('aGVs\nbG8'), 'base64')).bytes)).toBe('hello');
    expect([...(await decode(ascii('_-8'), 'base64')).bytes]).toEqual([0xff, 0xef]);
    await expect(decode(ascii('not base64!'), 'base64')).rejects.toThrow('The value is not base64 text.');
    await expect(decode(ascii('abcde'), 'base64')).rejects.toThrow('not base64');
  });

  it('decodes hex digits', async () => {
    expect([...(await decode(ascii('0xFF 00 7f'), 'hex')).bytes]).toEqual([0xff, 0x00, 0x7f]);
    await expect(decode(ascii('abc'), 'hex')).rejects.toThrow('The value is not hex text.');
  });
});
