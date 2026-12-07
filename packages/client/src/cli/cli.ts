import type { RedisReply } from '../api/api.gen';
import { escapeBytes, toBytes } from '../api/bytes';

/** A reply as redis-cli prints it: "text" in quotes, (integer) 1, (nil), (error) …, numbered array items */
export function formatReply(reply: RedisReply, indent = ''): string {
  switch (reply.type) {
    case 'string':
      return quoteReply(reply.value, reply.valueEncoding);
    case 'integer':
      return `(integer) ${reply.value}`;
    case 'nil':
      return '(nil)';
    case 'error':
      return `(error) ${reply.message}`;
    case 'array': {
      if (reply.items.length === 0) return '(empty array)';
      const width = String(reply.items.length).length;
      return reply.items
        .map((item, index) => {
          const number = `${String(index + 1).padStart(width)}) `;
          // the items of a nested array line up under the first one
          const inner = formatReply(item, indent + ' '.repeat(number.length));
          return `${index === 0 ? '' : indent}${number}${inner}`;
        })
        .join('\n');
    }
  }
}

/**
 * A string reply in double quotes like redis-cli: quotes, backslashes and control characters escaped; text that is
 * not UTF-8 with \xNN escapes
 */
function quoteReply(text: string, encoding: 'utf8' | 'base64'): string {
  const raw = encoding === 'utf8' ? text : escapeBytes(toBytes(text, encoding)).replace(/\\x5c/g, '\\\\');
  const escaped =
    encoding === 'utf8'
      ? raw.replace(/[\\"]/g, '\\$&').replace(CONTROL_CHARS, (char) => CONTROL[char] ?? hexEscape(char))
      : raw.replace(/"/g, '\\"');
  return `"${escaped}"`;
}

// control characters are what quoteReply escapes
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g;
const CONTROL: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

function hexEscape(char: string): string {
  return `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`;
}

/** The command name of a line, upper case; empty for an empty line */
export function commandName(line: string): string {
  return (line.trim().split(/\s+/)[0] ?? '').toUpperCase();
}

const CHANGES_CONNECTION =
  'changes the Redis connection that all users of Redis Commander share (the key tree too), not only this console';
const BLOCKS_CONNECTION = 'can block the Redis connection that all users of Redis Commander share until it returns';

/** Why a command needs a confirmation: it changes or blocks the shared connection, or removes all keys */
const RISKY: Record<string, string> = {
  SELECT: CHANGES_CONNECTION,
  SWAPDB: 'swaps two databases for all clients of the Redis server',
  SUBSCRIBE: CHANGES_CONNECTION,
  PSUBSCRIBE: CHANGES_CONNECTION,
  SSUBSCRIBE: CHANGES_CONNECTION,
  QUIT: CHANGES_CONNECTION,
  RESET: CHANGES_CONNECTION,
  AUTH: CHANGES_CONNECTION,
  HELLO: CHANGES_CONNECTION,
  CLIENT: 'can change or close connections, the shared one of Redis Commander too',
  BLPOP: BLOCKS_CONNECTION,
  BRPOP: BLOCKS_CONNECTION,
  BLMOVE: BLOCKS_CONNECTION,
  BLMPOP: BLOCKS_CONNECTION,
  BRPOPLPUSH: BLOCKS_CONNECTION,
  BZPOPMIN: BLOCKS_CONNECTION,
  BZPOPMAX: BLOCKS_CONNECTION,
  BZMPOP: BLOCKS_CONNECTION,
  WAIT: BLOCKS_CONNECTION,
  WAITAOF: BLOCKS_CONNECTION,
  FLUSHDB: 'deletes all keys of the database',
  FLUSHALL: 'deletes all keys of all databases',
  SHUTDOWN: 'stops the Redis server',
  DEBUG: 'can crash or stall the Redis server',
};

/** Why the command line needs a confirmation before it runs, or undefined */
export function riskOf(line: string): string | undefined {
  const name = commandName(line);
  if (name === 'XREAD' || name === 'XREADGROUP') {
    return /\sblock\s/i.test(` ${line} `) ? BLOCKS_CONNECTION : undefined;
  }
  return RISKY[name];
}

/**
 * The name of an entry of the command list: its leading upper case words ("MEMORY USAGE key [SAMPLES count]" →
 * "MEMORY USAGE"; "CLIENT REPLY ON|OFF|SKIP" → "CLIENT REPLY")
 */
export function entryName(entry: string): string {
  const words: string[] = [];
  for (const word of entry.split(' ')) {
    if (!/^[A-Z][A-Z0-9-]*$/.test(word)) break;
    words.push(word);
  }
  return words.join(' ');
}

/** The words of a line, upper case, single spaces */
function typedWords(line: string): string {
  return line.trimStart().toUpperCase().replace(/\s+/g, ' ');
}

/** The entries of the command list ("GET key") whose name continues what is typed, at most `limit` */
export function suggestions(commands: readonly string[], line: string, limit = 8): string[] {
  const typed = typedWords(line);
  if (typed.trim() === '') return [];
  return commands
    .filter((command) => {
      const name = entryName(command);
      // "get" also shows "GET key": the name typed in full is a choice too
      return name.startsWith(typed);
    })
    .slice(0, limit);
}

/** The syntax of the command of the line ("GET key"): the entry with the longest name the line starts with */
export function syntaxOf(commands: readonly string[], line: string): string | undefined {
  const typed = `${typedWords(line).trimEnd()} `;
  let best: string | undefined;
  for (const command of commands) {
    const name = entryName(command);
    if (name !== '' && typed.startsWith(`${name} `) && (!best || name.length > entryName(best).length)) best = command;
  }
  return best;
}

/**
 * The start of a key name being typed as the last word of the line, if the syntax of the command has a key at that
 * position ("GET us" → "us"; "DEL a b" → "b"), else undefined. Quoted words are not completed.
 */
export function keyArgument(commands: readonly string[], line: string): string | undefined {
  const syntax = syntaxOf(commands, line);
  if (!syntax || /\s$/.test(line)) return undefined;
  const words = line.trim().split(/\s+/);
  const partial = words.at(-1) ?? '';
  if (partial === '' || /^["']/.test(partial)) return undefined;
  const nameWords = entryName(syntax).split(' ').length;
  const index = words.length - 1 - nameWords;
  if (index < 0) return undefined;
  const tokens = syntax.split(' ').slice(nameWords);
  const token = tokens[index];
  // "DEL key [key ...]": the key repeats
  const isKey =
    token === undefined ? tokens.at(-1) === '...]' && tokens.at(-2) === '[key' : token.replace(/[[\]]/g, '') === 'key';
  return isKey ? partial : undefined;
}

/** A glob pattern (SCAN MATCH) of the keys starting with the text */
export function keyPrefixPattern(prefix: string): string {
  return `${prefix.replace(/[*?[\]\\]/g, '\\$&')}*`;
}

/** The line with its last word replaced by the key, quoted if needed, and a space after it */
export function completeKey(line: string, key: string): string {
  const word = /^[^\s"'\\]+$/.test(key) ? key : `"${key.replace(/["\\]/g, '\\$&')}"`;
  return `${line.replace(/\S+$/, '')}${word} `;
}
