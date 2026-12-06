import { describe, expect, it } from 'vitest';
import { parseCommands, quote, splitCommandLine } from '../src/redisCli.js';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const texts = (args: Uint8Array[] | undefined): string[] | undefined =>
  args?.map((arg) => new TextDecoder().decode(arg));

describe('quote', () => {
  it('puts text in double quotes', () => {
    expect(quote('abc')).toBe('"abc"');
    expect(quote('a b')).toBe('"a b"');
    expect(quote('')).toBe('""');
  });

  it('escapes quotes, backslashes and control characters like redis-cli', () => {
    expect(quote('say "hi"')).toBe('"say \\"hi\\""');
    expect(quote('a\\b')).toBe('"a\\\\b"');
    expect(quote('\n\r\t\b\x07')).toBe('"\\n\\r\\t\\b\\a"');
    expect(quote('\x01\x1f\x7f')).toBe('"\\x01\\x1f\\x7f"');
  });

  it('keeps non-ASCII characters of valid UTF-8', () => {
    expect(quote('é😀')).toBe('"é😀"');
    expect(quote(utf8('ü'))).toBe('"ü"');
    // a byte order mark at the start is part of the value
    expect(quote(bytes(0xef, 0xbb, 0xbf, 0x41))).toBe('"\ufeffA"');
  });

  it('writes bytes that are not valid UTF-8 as \\xHH', () => {
    expect(quote(bytes(0xff, 0x41, 0x00))).toBe('"\\xffA\\x00"');
    // all bytes from 0x7f on are escaped in binary values, also the ones of UTF-8 characters
    expect(quote(bytes(0xc3, 0xbc, 0xff))).toBe('"\\xc3\\xbc\\xff"');
  });

  it('quotes numbers', () => {
    expect(quote(42)).toBe('"42"');
    expect(quote(1.5)).toBe('"1.5"');
  });
});

describe('parseCommands', () => {
  it('returns one command per line with its line number, skipping empty lines', () => {
    const commands = parseCommands('SET a 1\n\n  \nRPUSH list x y\n');
    expect(commands.map((c) => c.line)).toEqual([1, 4]);
    expect(texts(commands[0]?.args)).toEqual(['SET', 'a', '1']);
    expect(texts(commands[1]?.args)).toEqual(['RPUSH', 'list', 'x', 'y']);
  });

  it('returns nothing for an empty text', () => {
    expect(parseCommands('')).toEqual([]);
    expect(parseCommands(' \t\n\r\n')).toEqual([]);
  });

  it('reads double quoted arguments with escapes', () => {
    const [command] = parseCommands('SET "a key" "line\\nnext \\"q\\" \\\\ \\x41\\x00"');
    expect(command?.args?.[1]).toEqual(utf8('a key'));
    expect(command?.args?.[2]).toEqual(utf8('line\nnext "q" \\ A\0'));
  });

  it("reads single quoted arguments, only \\' is an escape", () => {
    const [command] = parseCommands("SET 'it\\'s' 'a\\nb'");
    expect(texts(command?.args)).toEqual(['SET', "it's", 'a\\nb']);
  });

  it('joins quoted and unquoted parts of one argument', () => {
    const [command] = parseCommands('SET key"name"x \'a\'"b"');
    expect(texts(command?.args)).toEqual(['SET', 'keynamex', 'ab']);
  });

  it('continues a command over newlines inside quotes and counts the lines', () => {
    const commands = parseCommands('SET a "x\ny"\nSET b 2');
    expect(commands.map((c) => c.line)).toEqual([1, 3]);
    expect(texts(commands[0]?.args)).toEqual(['SET', 'a', 'x\ny']);
  });

  it('returns arguments as UTF-8 bytes', () => {
    const [command] = parseCommands('SET k é😀');
    expect(command?.args?.[2]).toEqual(utf8('é😀'));
  });

  it('stops with an error at unbalanced quotes', () => {
    const commands = parseCommands('SET a 1\nSET b "open\nSET c 3');
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual({ line: 2, error: 'unbalanced quotes' });
  });

  it('reads back what quote() wrote, for all byte values', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const [command] = parseCommands(`SET ${quote(utf8('k'))} ${quote(all)}`);
    expect(command?.args?.[2]).toEqual(all);
    const [text] = parseCommands(`SET k ${quote('é "q" \\ \n end')}`);
    expect(texts(text?.args)?.[2]).toBe('é "q" \\ \n end');
  });
});

describe('splitCommandLine', () => {
  it('splits at whitespace', () => {
    expect(splitCommandLine('set key value')).toEqual(['set', 'key', 'value']);
  });

  it('keeps empty quotes as an empty argument', () => {
    expect(splitCommandLine('get ""')).toEqual(['get', '']);
  });

  it('groups quoted arguments', () => {
    expect(splitCommandLine('set "key" value')).toEqual(['set', 'key', 'value']);
    expect(splitCommandLine('set "key b" value')).toEqual(['set', 'key b', 'value']);
    expect(splitCommandLine("set 'keyname' value")).toEqual(['set', 'keyname', 'value']);
    expect(splitCommandLine("set 'keyname b' value")).toEqual(['set', 'keyname b', 'value']);
  });

  it('takes the character after a backslash as is', () => {
    expect(splitCommandLine('set "key\\ name" value')).toEqual(['set', 'key name', 'value']);
    expect(splitCommandLine('set a\\"b value')).toEqual(['set', 'a"b', 'value']);
  });

  it('drops an argument with an unterminated quote', () => {
    expect(splitCommandLine('set "keyname value')).toEqual(['set']);
    expect(splitCommandLine("set 'keyname value")).toEqual(['set']);
  });

  it('ignores a backslash at the end', () => {
    // before the move to this package the argument ended with the text "undefined"
    expect(splitCommandLine('get abc\\')).toEqual(['get', 'abc']);
  });
});
