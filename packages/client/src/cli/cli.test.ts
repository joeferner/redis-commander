import { describe, expect, it } from 'vitest';
import {
  commandName,
  completeKey,
  entryName,
  formatReply,
  keyArgument,
  keyPrefixPattern,
  riskOf,
  suggestions,
  syntaxOf,
} from './cli';

const COMMANDS = [
  'GET key',
  'GETRANGE key start end',
  'GETSET key value',
  'CLIENT LIST',
  'CLIENT REPLY ON|OFF|SKIP',
  'MEMORY USAGE key [SAMPLES count]',
  'SET key value [EX seconds]',
];

describe('formatReply', () => {
  it('prints replies like redis-cli', () => {
    expect(formatReply({ type: 'string', value: 'say "hi"\n\\', valueEncoding: 'utf8' })).toBe('"say \\"hi\\"\\n\\\\"');
    expect(formatReply({ type: 'string', value: 'héllo', valueEncoding: 'utf8' })).toBe('"héllo"');
    expect(formatReply({ type: 'string', value: btoa('\xff\\"'), valueEncoding: 'base64' })).toBe('"\\xff\\\\\\""');
    expect(formatReply({ type: 'integer', value: 42 })).toBe('(integer) 42');
    expect(formatReply({ type: 'nil' })).toBe('(nil)');
    expect(formatReply({ type: 'error', message: 'ERR unknown command' })).toBe('(error) ERR unknown command');
    expect(formatReply({ type: 'array', items: [] })).toBe('(empty array)');
  });

  it('numbers array items and lines up nested arrays', () => {
    const text = (value: string) => ({ type: 'string' as const, value, valueEncoding: 'utf8' as const });
    const reply = {
      type: 'array' as const,
      items: [
        text('a'),
        { type: 'array' as const, items: [text('b'), { type: 'integer' as const, value: 1 }] },
        ...Array.from({ length: 8 }, (_, index) => text(`x${index}`)),
      ],
    };
    expect(formatReply(reply).split('\n').slice(0, 4)).toEqual([
      ' 1) "a"',
      ' 2) 1) "b"',
      '    2) (integer) 1',
      ' 3) "x0"',
    ]);
    expect(formatReply(reply).split('\n').at(-1)).toBe('10) "x7"');
  });
});

describe('commands', () => {
  it('takes the name of a line and of an entry of the command list', () => {
    expect(commandName('  get  a ')).toBe('GET');
    expect(commandName('')).toBe('');
    expect(entryName('MEMORY USAGE key [SAMPLES count]')).toBe('MEMORY USAGE');
    expect(entryName('CLIENT REPLY ON|OFF|SKIP')).toBe('CLIENT REPLY');
  });

  it('suggests the commands whose names continue the line', () => {
    expect(suggestions(COMMANDS, 'get')).toEqual(['GET key', 'GETRANGE key start end', 'GETSET key value']);
    // after the name and a space: the arguments, no more names
    expect(suggestions(COMMANDS, 'get ')).toEqual([]);
    expect(suggestions(COMMANDS, 'client ')).toEqual(['CLIENT LIST', 'CLIENT REPLY ON|OFF|SKIP']);
    expect(suggestions(COMMANDS, 'get a')).toEqual([]);
    expect(suggestions(COMMANDS, ' ')).toEqual([]);
  });

  it('shows the syntax of the command of the line', () => {
    expect(syntaxOf(COMMANDS, 'get')).toBe('GET key');
    expect(syntaxOf(COMMANDS, 'GET foo')).toBe('GET key');
    expect(syntaxOf(COMMANDS, 'memory usage k')).toBe('MEMORY USAGE key [SAMPLES count]');
    expect(syntaxOf(COMMANDS, 'GETR')).toBeUndefined();
  });

  it('asks before commands that change or block the shared connection', () => {
    expect(riskOf('select 1')).toContain('changes the Redis connection');
    expect(riskOf('BLPOP q 0')).toContain('can block');
    expect(riskOf('XREAD BLOCK 0 STREAMS s $')).toContain('can block');
    expect(riskOf('XREAD COUNT 1 STREAMS s 0')).toBeUndefined();
    expect(riskOf('flushdb')).toBe('deletes all keys of the database');
    expect(riskOf('GET a')).toBeUndefined();
  });
});

describe('key names', () => {
  const commands = ['GET key', 'DEL key [key ...]', 'HGET key field', 'MEMORY USAGE key [SAMPLES count]', 'PING'];

  it('completes the words where the syntax has a key', () => {
    expect(keyArgument(commands, 'GET us')).toBe('us');
    expect(keyArgument(commands, 'get us')).toBe('us');
    expect(keyArgument(commands, 'DEL a b')).toBe('b');
    expect(keyArgument(commands, 'MEMORY USAGE us')).toBe('us');
    expect(keyArgument(commands, 'HGET h f')).toBeUndefined();
    expect(keyArgument(commands, 'GET us ')).toBeUndefined();
    expect(keyArgument(commands, 'GET "us')).toBeUndefined();
    expect(keyArgument(commands, 'GE')).toBeUndefined();
    expect(keyArgument(commands, 'PING x')).toBeUndefined();
  });

  it('searches the keys starting with the word, glob characters escaped', () => {
    expect(keyPrefixPattern('user:')).toBe('user:*');
    expect(keyPrefixPattern('a*b?[c]\\')).toBe('a\\*b\\?\\[c\\]\\\\*');
  });

  it('puts the key in place of the last word, quoted if needed', () => {
    expect(completeKey('GET us', 'user:1')).toBe('GET user:1 ');
    expect(completeKey('DEL a b', 'my key')).toBe('DEL a "my key" ');
    expect(completeKey('GET q', 'say "hi"')).toBe('GET "say \\"hi\\"" ');
  });
});
