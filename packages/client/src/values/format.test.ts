import { describe, expect, it } from 'vitest';
import { formatBytes, formatTtl } from './format';
import { defaultStringMode, parseJsonDocument } from './stringView';

describe('formatTtl', () => {
  it('shows the two largest units of the time left', () => {
    expect([-1, 0, 45, 60, 3725, 86400, 90061, 3 * 86400 + 59].map(formatTtl)).toEqual([
      'no expiry',
      '0 s',
      '45 s',
      '1 min',
      '1 h 2 min',
      '1 d',
      '1 d 1 h',
      '3 d',
    ]);
  });
});

describe('formatBytes', () => {
  it('uses binary units', () => {
    expect([0, 1, 1023, 1536, 10 * 1024 * 1024, 3 * 1024 ** 3].map(formatBytes)).toEqual([
      '0 bytes',
      '1 byte',
      '1023 bytes',
      '1.5 KiB',
      '10 MiB',
      '3.0 GiB',
    ]);
  });
});

describe('string view', () => {
  it('parses JSON objects and arrays only', () => {
    expect(parseJsonDocument(' {"a":[1]}')).toEqual({ a: [1] });
    expect(parseJsonDocument('[1,2]')).toEqual([1, 2]);
    expect(parseJsonDocument('42')).toBeUndefined();
    expect(parseJsonDocument('"text"')).toBeUndefined();
    expect(parseJsonDocument('{broken')).toBeUndefined();
  });

  it('opens binary values as hex and JSON as tree if configured', () => {
    const config = { binaryAsHex: true, jsonViewAsDefault: ['string' as const] };
    expect(defaultStringMode(true, false, config)).toBe('hex');
    expect(defaultStringMode(true, false, { ...config, binaryAsHex: false })).toBe('text');
    expect(defaultStringMode(false, true, config)).toBe('json');
    expect(defaultStringMode(false, true, { ...config, jsonViewAsDefault: [] })).toBe('text');
    expect(defaultStringMode(false, false, config)).toBe('text');
    // the elements of other types by ui.jsonViewAsDefault of their type
    expect(defaultStringMode(false, true, config, 'hash')).toBe('text');
    expect(defaultStringMode(false, true, { ...config, jsonViewAsDefault: ['hash'] }, 'hash')).toBe('json');
  });
});
