'use strict';

/**
 * Export and import of Redis data (replaces node-redis-dump2).
 *
 * Formats:
 * - "redis": one Redis command per line (SET, RPUSH, SADD, ZADD, HSET, XADD, JSON.SET, PEXPIRE).
 *   Keys of other types are written as RESTOREB64 lines. Arguments are quoted like redis-cli does,
 *   binary data is written as \xHH escapes.
 * - "dump-base64": one `RESTOREB64 "key" <ttl in ms> "<base64 of DUMP>"` line per key.
 * - "json": an object of key name to value, export only. Zsets are written as a list of members,
 *   keys of other types (modules except ReJSON) are left out.
 *
 * The import reads the "redis" and "dump-base64" formats, both may be mixed. Commands are read
 * like redis-cli does, a newline outside quotes ends a command.
 *
 * All Redis commands are sent with upper case names via callBuffer(): this keeps binary data and
 * skips the reply transformers of ioredis and lib/ioredis-stream.js (they are registered for the
 * lower case names).
 */

const EXPORT_TYPES = ['redis', 'dump-base64', 'json'];

const IMPORT_COMMANDS = new Set([
  'SET',
  'RPUSH',
  'RPUSHX',
  'LPUSH',
  'LPUSHX',
  'LSET',
  'LTRIM',
  'SADD',
  'ZADD',
  'HSET',
  'XADD',
  'JSON.SET',
  'EXPIRE',
  'PEXPIRE',
  'RESTORE',
  'RESTOREB64',
]);

const SCAN_COUNT = 1000;
const IMPORT_CHUNK_SIZE = 1000;
const MAX_ERROR_MESSAGES = 100;

const ESCAPES = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\x07': '\\a' };
const UNESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', a: '\x07' };

function hexEscape(code) {
  return '\\x' + code.toString(16).padStart(2, '0');
}

/**
 * Quote a value as redis-cli does: double quotes, escapes for quotes, backslashes and control
 * characters, \xHH for bytes that are not valid UTF-8.
 *
 * @param {Buffer|string|number} value
 * @returns {string}
 */
function quote(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  const text = buf.toString('utf8');
  let out = '"';
  if (Buffer.from(text, 'utf8').equals(buf)) {
    for (const ch of text) {
      const code = ch.codePointAt(0);
      out += ESCAPES[ch] ?? (code < 0x20 || code === 0x7f ? hexEscape(code) : ch);
    }
  } else {
    for (const code of buf) {
      const ch = String.fromCharCode(code);
      out += ESCAPES[ch] ?? (code < 0x20 || code >= 0x7f ? hexEscape(code) : ch);
    }
  }
  return out + '"';
}

/**
 * Split a text into commands and their arguments, like redis-cli: whitespace separates arguments,
 * a newline outside quotes ends a command. Double quoted strings support \", \\, \n, \r, \t, \b, \a
 * and \xHH, single quoted strings support \'.
 *
 * @param {string} text
 * @returns {Array<{line: number, args?: Buffer[], error?: string}>}
 */
function parseCommands(text) {
  const commands = [];
  const n = text.length;
  let args = [];
  let line = 1;
  let startLine = 1;
  let i = 0;

  const endCommand = () => {
    if (args.length) commands.push({ line: startLine, args });
    args = [];
  };
  const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v';
  const takeChar = (bytes) => {
    const ch = String.fromCodePoint(text.codePointAt(i));
    bytes.push(...Buffer.from(ch));
    i += ch.length;
  };

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      endCommand();
      line++;
      i++;
      continue;
    }
    if (isSpace(ch)) {
      i++;
      continue;
    }
    if (!args.length) startLine = line;

    const bytes = [];
    while (i < n && !isSpace(text[i]) && text[i] !== '\n') {
      const q = text[i];
      if (q !== '"' && q !== "'") {
        takeChar(bytes);
        continue;
      }
      i++;
      let closed = false;
      while (i < n) {
        const c = text[i];
        if (c === q) {
          closed = true;
          i++;
          break;
        }
        if (c === '\n') line++;
        if (c === '\\' && i + 1 < n) {
          const e = text[i + 1];
          if (q === '"' && e === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 2, i + 4))) {
            bytes.push(parseInt(text.slice(i + 2, i + 4), 16));
            i += 4;
            continue;
          }
          if (q === '"' || e === "'") {
            i++;
            if (UNESCAPES[e] && q === '"') {
              bytes.push(UNESCAPES[e].charCodeAt(0));
              i++;
            } else {
              takeChar(bytes);
            }
            continue;
          }
        }
        takeChar(bytes);
      }
      if (!closed) {
        // the rest of the text was read into this argument, nothing left to parse
        commands.push({ line: startLine, error: 'unbalanced quotes' });
        return commands;
      }
    }
    args.push(Buffer.from(bytes));
  }
  endCommand();
  return commands;
}

/** @returns {Array} the connection itself or the master nodes of a cluster */
function masterNodes(redis) {
  return redis.isCluster ? redis.nodes('master') : [redis];
}

function escapeGlob(str) {
  return str.replace(/[*?[\]\\]/g, '\\$&');
}

function pairs(list) {
  const result = [];
  for (let i = 0; i < list.length; i += 2) result.push([list[i], list[i + 1]]);
  return result;
}

async function dumpLine(redis, key) {
  const [pttl, dump] = await Promise.all([redis.callBuffer('PTTL', key), redis.callBuffer('DUMP', key)]);
  if (dump === null) return null;
  return `RESTOREB64 ${quote(key)} ${pttl > 0 ? pttl : 0} "${dump.toString('base64')}"\n`;
}

async function redisLines(redis, key) {
  const type = (await redis.callBuffer('TYPE', key)).toString();
  const k = quote(key);
  let lines;
  switch (type) {
    case 'none':
      return null;
    case 'string':
      lines = [`SET ${k} ${quote(await redis.callBuffer('GET', key))}`];
      break;
    case 'list':
      lines = (await redis.callBuffer('LRANGE', key, 0, -1)).map((v) => `RPUSH ${k} ${quote(v)}`);
      break;
    case 'set':
      lines = (await redis.callBuffer('SMEMBERS', key)).map((m) => `SADD ${k} ${quote(m)}`);
      break;
    case 'zset':
      lines = pairs(await redis.callBuffer('ZRANGE', key, 0, -1, 'WITHSCORES')).map(
        ([member, score]) => `ZADD ${k} ${score} ${quote(member)}`,
      );
      break;
    case 'hash':
      lines = pairs(await redis.callBuffer('HGETALL', key)).map(([f, v]) => `HSET ${k} ${quote(f)} ${quote(v)}`);
      break;
    case 'stream':
      lines = (await redis.callBuffer('XRANGE', key, '-', '+')).map(
        ([id, fields]) => `XADD ${k} ${id} ${fields.map(quote).join(' ')}`,
      );
      break;
    case 'ReJSON-RL':
      lines = [`JSON.SET ${k} $ ${quote(await redis.callBuffer('JSON.GET', key))}`];
      break;
    default:
      // module types without a command to write them
      return dumpLine(redis, key);
  }
  const pttl = await redis.callBuffer('PTTL', key);
  if (pttl > 0) lines.push(`PEXPIRE ${k} ${pttl}`);
  return lines.join('\n') + '\n';
}

async function jsonValue(redis, key) {
  const type = (await redis.callBuffer('TYPE', key)).toString();
  const toStrings = (list) => list.map((v) => v.toString());
  switch (type) {
    case 'string':
      return (await redis.callBuffer('GET', key))?.toString();
    case 'list':
      return toStrings(await redis.callBuffer('LRANGE', key, 0, -1));
    case 'set':
      return toStrings(await redis.callBuffer('SMEMBERS', key));
    case 'zset':
      return toStrings(await redis.callBuffer('ZRANGE', key, 0, -1));
    case 'hash':
      return Object.fromEntries(pairs(toStrings(await redis.callBuffer('HGETALL', key))));
    case 'stream':
      return (await redis.callBuffer('XRANGE', key, '-', '+')).map(([id, fields]) => ({
        id: id.toString(),
        data: Object.fromEntries(pairs(toStrings(fields))),
      }));
    case 'ReJSON-RL':
      return JSON.parse((await redis.callBuffer('JSON.GET', key)).toString());
    default:
      return undefined;
  }
}

async function jsonEntry(redis, key) {
  const value = await jsonValue(redis, key);
  return value === undefined ? null : `${JSON.stringify(key.toString())}:${JSON.stringify(value)}`;
}

/**
 * Export all keys starting with keyPrefix.
 *
 * @param {object} redis ioredis client or cluster
 * @param {{type?: string, keyPrefix?: string}} options
 * @returns {AsyncGenerator<string>} chunks of the export, nothing is sent to Redis before the first read
 */
async function* exportData(redis, { type = 'redis', keyPrefix = '' } = {}) {
  if (!EXPORT_TYPES.includes(type)) throw new Error(`Unknown export type "${type}"`);
  const exportKey = { redis: redisLines, 'dump-base64': dumpLine, json: jsonEntry }[type];
  const match = escapeGlob(keyPrefix) + '*';
  let first = true;

  for (const node of masterNodes(redis)) {
    for await (const keys of node.scanBufferStream({ match, count: SCAN_COUNT })) {
      const chunks = await Promise.all(keys.map((key) => exportKey(redis, key)));
      for (const chunk of chunks) {
        if (chunk === null) continue; // deleted meanwhile, or not exported
        if (type === 'json') {
          yield (first ? '{' : ',') + chunk;
        } else {
          yield chunk;
        }
        first = false;
      }
    }
  }
  if (type === 'json') yield first ? '{}' : '}';
}

/**
 * Import Redis commands, one per line. Only commands that write data are allowed. Lines with errors
 * are counted and reported, the other lines are still imported.
 *
 * @param {object} redis ioredis client or cluster
 * @param {string} text
 * @param {{clear?: boolean}} options clear: flush the database before the import
 * @returns {Promise<{inserted: number, errors: number, errorMsgs: string[]}>}
 */
async function importData(redis, text, { clear = false } = {}) {
  const commands = parseCommands(text);
  const errors = [];
  let inserted = 0;

  if (clear) await Promise.all(masterNodes(redis).map((node) => node.flushdb()));

  for (let start = 0; start < commands.length; start += IMPORT_CHUNK_SIZE) {
    const chunk = commands.slice(start, start + IMPORT_CHUNK_SIZE);
    // sent without waiting for each reply, the order of the commands of a key stays the same
    const results = await Promise.allSettled(
      chunk.map(async (cmd) => {
        if (cmd.error) throw new Error(cmd.error);
        let [name, ...args] = cmd.args;
        name = name.toString().toUpperCase();
        if (!IMPORT_COMMANDS.has(name)) throw new Error(`command "${name}" is not allowed in an import`);
        if (name === 'RESTOREB64') {
          if (args.length < 3) throw new Error('RESTOREB64 needs key, ttl and data');
          name = 'RESTORE';
          args[2] = Buffer.from(args[2].toString(), 'base64');
        }
        return redis.callBuffer(name, ...args);
      }),
    );
    results.forEach((result, idx) => {
      if (result.status === 'fulfilled') inserted++;
      else errors.push(`line ${chunk[idx].line}: ${result.reason.message}`);
    });
  }

  return { inserted, errors: errors.length, errorMsgs: errors.slice(0, MAX_ERROR_MESSAGES) };
}

module.exports = { EXPORT_TYPES, exportData, importData, parseCommands, quote };
