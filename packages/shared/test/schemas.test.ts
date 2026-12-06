import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConnectionId,
  Encoding,
  KeyRef,
  KeyTreeNode,
  ProblemDetails,
  RedisValue,
  ZSetScore,
  isBase64,
} from '../src/schemas/index.js';

describe('Encoding and base64', () => {
  it('accepts utf8 and base64 only', () => {
    expect(Encoding.parse('utf8')).toBe('utf8');
    expect(Encoding.parse('base64')).toBe('base64');
    expect(Encoding.safeParse('hex').success).toBe(false);
  });

  it('isBase64 accepts padded standard base64 only', () => {
    for (const value of ['', 'AA==', 'AAA=', 'AAAA', 'aGVsbG8gd29ybGQ=', '+/+/'])
      expect(isBase64(value), value).toBe(true);
    for (const value of ['A', 'AA', 'AA=', 'A===', 'aGVsbG8gd29ybGQ', '-_-_', 'AA AA', 'AA==AA==']) {
      expect(isBase64(value), value).toBe(false);
    }
  });
});

describe('ConnectionId', () => {
  it('is a non-empty string', () => {
    expect(ConnectionId.parse('R:localhost:6379:0')).toBe('R:localhost:6379:0');
    expect(ConnectionId.safeParse('').success).toBe(false);
    expect(ConnectionId.safeParse('x'.repeat(1025)).success).toBe(false);
  });
});

describe('KeyRef', () => {
  it('defaults keyEncoding to utf8, allows any key name incl. the empty one', () => {
    expect(KeyRef.parse({ connectionId: 'c', key: 'user:1/a%2Fb' })).toEqual({
      connectionId: 'c',
      key: 'user:1/a%2Fb',
      keyEncoding: 'utf8',
    });
    expect(KeyRef.parse({ connectionId: 'c', key: '' }).key).toBe('');
  });

  it('checks base64 key names', () => {
    expect(KeyRef.parse({ connectionId: 'c', key: 'AP8=', keyEncoding: 'base64' }).key).toBe('AP8=');
    const result = KeyRef.safeParse({ connectionId: 'c', key: 'not base64!', keyEncoding: 'base64' });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['key'], message: 'key is not valid base64' }),
    ]);
  });

  it('needs a connection id and a key', () => {
    expect(KeyRef.safeParse({ key: 'a' }).success).toBe(false);
    expect(KeyRef.safeParse({ connectionId: 'c' }).success).toBe(false);
  });
});

describe('ZSetScore', () => {
  it('accepts the scores Redis returns', () => {
    for (const score of [
      '0',
      '1',
      '-3',
      '1.5',
      '-0.25',
      '.5',
      '1e+20',
      '1.7976931348623157e+308',
      'inf',
      '-inf',
      '+inf',
    ]) {
      expect(ZSetScore.safeParse(score).success, score).toBe(true);
    }
  });

  it('rejects other strings', () => {
    for (const score of ['', 'nan', 'abc', '1,5', '1.2.3', 'infinity', ' 1']) {
      expect(ZSetScore.safeParse(score).success, score).toBe(false);
    }
  });
});

describe('RedisValue', () => {
  it('is chosen by the type', () => {
    const values = [
      { type: 'string', value: 'abc', valueEncoding: 'utf8' },
      { type: 'list', start: 0, items: [{ value: 'a', valueEncoding: 'utf8' }], length: 1 },
      { type: 'set', cursor: '0', members: [{ member: 'AP8=', memberEncoding: 'base64' }], length: 1 },
      { type: 'zset', start: 0, members: [{ member: 'm', memberEncoding: 'utf8', score: 'inf' }], length: 1 },
      {
        type: 'hash',
        cursor: '12',
        fields: [
          { field: 'f', fieldEncoding: 'utf8', value: 'v', valueEncoding: 'utf8', valueLength: 1 },
          { field: 'big', fieldEncoding: 'utf8', valueLength: 100000 },
        ],
        length: 2,
      },
      {
        type: 'stream',
        entries: [
          {
            id: '1700000000000-0',
            fields: [
              { name: 'a', nameEncoding: 'utf8', value: '1', valueEncoding: 'utf8' },
              { name: 'a', nameEncoding: 'utf8', value: '2', valueEncoding: 'utf8' },
            ],
          },
        ],
        length: 1,
      },
      { type: 'ReJSON-RL', value: { a: [1, 'b', null, true] } },
    ];
    for (const value of values) expect(RedisValue.parse(value), value.type).toEqual(value);
  });

  it('rejects values not matching their type', () => {
    expect(RedisValue.safeParse({ type: 'string', items: [] }).success).toBe(false);
    expect(RedisValue.safeParse({ type: 'unknown', value: 'x' }).success).toBe(false);
    expect(RedisValue.safeParse({ type: 'stream', entries: [{ id: 'abc', fields: [] }], length: 1 }).success).toBe(
      false,
    );
  });
});

describe('KeyTreeNode', () => {
  it('describes keys and folders', () => {
    expect(KeyTreeNode.parse({ name: 'user:', nameEncoding: 'utf8', folder: true, count: 3 }).folder).toBe(true);
    expect(
      KeyTreeNode.parse({ name: 'list', nameEncoding: 'utf8', folder: false, count: 0, type: 'list', size: 4 }).size,
    ).toBe(4);
    expect(KeyTreeNode.safeParse({ name: 'a', nameEncoding: 'utf8', folder: false, count: -1 }).success).toBe(false);
  });
});

describe('ProblemDetails', () => {
  it('matches the error responses of covenix and the API', () => {
    const problem = {
      type: 'about:blank',
      title: 'Unprocessable Entity',
      status: 422,
      errors: [{ path: ['items', 0, 'key'], message: 'Required' }],
    };
    expect(ProblemDetails.parse(problem)).toEqual(problem);
    expect(ProblemDetails.safeParse({ type: 'about:blank', title: 'OK', status: 200 }).success).toBe(false);
  });
});

describe('JSON Schema', () => {
  it('names the schemas, so they become components of the OpenAPI document', () => {
    const schema = z.toJSONSchema(RedisValue, { io: 'output' }) as { $defs?: Record<string, unknown> };
    expect(Object.keys(schema.$defs ?? {})).toEqual(
      expect.arrayContaining(['StringValue', 'ListValue', 'ZSetValue', 'ZSetScore', 'StreamEntry', 'Encoding']),
    );
    const keyRef = z.toJSONSchema(KeyRef, { io: 'input' }) as { $defs?: Record<string, unknown> };
    expect(Object.keys(keyRef.$defs ?? {})).toEqual(expect.arrayContaining(['ConnectionId', 'Encoding']));
  });
});
