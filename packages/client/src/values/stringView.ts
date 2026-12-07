import type { JsonViewType } from '../api/api.gen';

/** How a string value is shown: as text (the editor), as a JSON tree, or as hex dump */
export type StringMode = 'text' | 'json' | 'hex';

/** Values larger than this are not parsed as JSON on their own (the JSON tree of large values is slow) */
export const MAX_AUTO_JSON_LENGTH = 1_000_000;

/** The parsed JSON of a text if it is a JSON object or array, else undefined (numbers and strings stay text) */
export function parseJsonDocument(text: string): object | undefined {
  const start = text.trimStart()[0];
  if (start !== '{' && start !== '[') return undefined;
  try {
    return JSON.parse(text) as object;
  } catch {
    return undefined;
  }
}

/** The mode a value opens in: binary values as hex dump (ui.binaryAsHex), JSON as tree (ui.jsonViewAsDefault) */
export function defaultStringMode(
  binary: boolean,
  isJson: boolean,
  config: { binaryAsHex: boolean; jsonViewAsDefault: JsonViewType[] },
): StringMode {
  if (binary) return config.binaryAsHex ? 'hex' : 'text';
  if (isJson && config.jsonViewAsDefault.includes('string')) return 'json';
  return 'text';
}
