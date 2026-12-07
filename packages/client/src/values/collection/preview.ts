import type { Encoding } from '../../api/api.gen';
import { escapeBytes, toBytes } from '../../api/bytes';

/** Characters of a value shown in a row of an element list; the dialog shows all */
export const PREVIEW_LENGTH = 200;

/** One line of a value for a row: new lines and tabs as symbols, binary bytes as \xNN, cut after PREVIEW_LENGTH */
export function previewText(text: string, encoding: Encoding): string {
  if (encoding === 'base64') {
    const bytes = toBytes(text, encoding);
    const shown = escapeBytes(bytes.subarray(0, PREVIEW_LENGTH));
    return bytes.length > PREVIEW_LENGTH ? `${shown}…` : shown;
  }
  const shown = text.slice(0, PREVIEW_LENGTH).replace(/\r?\n/g, '⏎').replace(/\t/g, '⇥');
  return text.length > PREVIEW_LENGTH ? `${shown}…` : shown;
}

/** A unique string of an element value, e.g. for React keys */
export function elementId(text: string, encoding: Encoding): string {
  return `${encoding}:${text}`;
}

/** A score of a sorted set as Redis takes it: a number, or inf / -inf */
export const SCORE_PATTERN = /^(?:[+-]?inf|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/;

/** An entry id XADD takes: "*" (Redis makes one), a time ("5"), a time and a sequence ("5-1") or "5-*" */
export const STREAM_ID_PATTERN = /^(?:\*|\d+(?:-(?:\d+|\*))?)$/;
