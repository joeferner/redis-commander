// Reading and writing Redis commands as text, like redis-cli: the import and export of the server and
// the command line of the web UI.

/** a command read by {@link parseCommands}: its arguments, or the error that stopped reading */
export interface ParsedCommand {
  /** line of the text where the command starts, counted from 1 */
  line: number;
  args?: Uint8Array[];
  error?: string;
}

const ESCAPES: Record<string, string> = {
  '"': '\\"',
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\b': '\\b',
  '\x07': '\\a',
};
const UNESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', a: '\x07' };

const encoder = new TextEncoder();
// fatal: invalid UTF-8 throws; ignoreBOM: keeps a byte order mark at the start as a character
const strictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function hexEscape(code: number): string {
  return '\\x' + code.toString(16).padStart(2, '0');
}

/** the text of UTF-8 bytes, or undefined if they are not valid UTF-8 */
function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return strictDecoder.decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Quote a value as redis-cli does: double quotes, escapes for quotes, backslashes and control
 * characters, \xHH for bytes that are not valid UTF-8.
 */
export function quote(value: Uint8Array | string | number): string {
  const bytes = value instanceof Uint8Array ? value : encoder.encode(String(value));
  const text = decodeUtf8(bytes);
  let out = '"';
  if (text !== undefined) {
    for (const ch of text) {
      const code = ch.codePointAt(0) ?? 0;
      out += ESCAPES[ch] ?? (code < 0x20 || code === 0x7f ? hexEscape(code) : ch);
    }
  } else {
    for (const code of bytes) {
      const ch = String.fromCharCode(code);
      out += ESCAPES[ch] ?? (code < 0x20 || code >= 0x7f ? hexEscape(code) : ch);
    }
  }
  return out + '"';
}

/**
 * Split a text into commands and their arguments, like redis-cli: whitespace separates arguments,
 * a newline outside quotes ends a command. Double quoted strings support \", \\, \n, \r, \t, \b, \a
 * and \xHH, single quoted strings support \'. Arguments are UTF-8 bytes (binary data from \xHH).
 */
export function parseCommands(text: string): ParsedCommand[] {
  const commands: ParsedCommand[] = [];
  const n = text.length;
  let args: Uint8Array[] = [];
  let line = 1;
  let startLine = 1;
  let i = 0;

  const endCommand = (): void => {
    if (args.length) commands.push({ line: startLine, args });
    args = [];
  };
  const isSpace = (ch: string | undefined): boolean =>
    ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v';
  const takeChar = (bytes: number[]): void => {
    const ch = String.fromCodePoint(text.codePointAt(i) ?? 0);
    bytes.push(...encoder.encode(ch));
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

    const bytes: number[] = [];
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
          const e = text[i + 1] ?? '';
          if (q === '"' && e === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 2, i + 4))) {
            bytes.push(parseInt(text.slice(i + 2, i + 4), 16));
            i += 4;
            continue;
          }
          if (q === '"' || e === "'") {
            i++;
            const unescaped = UNESCAPES[e];
            if (unescaped !== undefined && q === '"') {
              bytes.push(unescaped.charCodeAt(0));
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
    args.push(Uint8Array.from(bytes));
  }
  endCommand();
  return commands;
}

/**
 * Split one command line of the web UI into its arguments: whitespace separates arguments, double
 * and single quotes group them, a backslash takes the next character as is. An unterminated quote
 * drops the last argument.
 */
export function splitCommandLine(str: string): string[] {
  const results: string[] = [];
  let word = '';
  let validWord = false;
  for (let i = 0; i < str.length;) {
    if (/\s/.test(str[i] ?? '')) {
      // skip spaces
      while (i < str.length && /\s/.test(str[i] ?? '')) {
        i++;
      }
      results.push(word);
      word = '';
      validWord = false;
      continue;
    }

    const q = str[i];
    if (q === '"' || q === "'") {
      i++;
      while (i < str.length) {
        if (str[i] === q) {
          validWord = true;
          break;
        }
        if (str[i] === '\\') {
          i++;
        }
        word += str[i++] ?? '';
      }
      i++;
      continue;
    }

    if (str[i] === '\\') {
      // as before the move to this package: does not make the word valid on its own
      i++;
      word += str[i++] ?? '';
      continue;
    }
    validWord = true;
    word += str[i++] ?? '';
  }
  if (validWord) {
    results.push(word);
  }
  return results;
}
