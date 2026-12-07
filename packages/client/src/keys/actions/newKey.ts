import type { JsonValue, NewKeyValueInput } from '../../api/api.gen';
import { SCORE_PATTERN, STREAM_ID_PATTERN } from '../../values/collection/preview';

export const KEY_TYPES = [
  { value: 'string', label: 'String' },
  { value: 'list', label: 'List' },
  { value: 'set', label: 'Set' },
  { value: 'zset', label: 'Sorted set' },
  { value: 'hash', label: 'Hash' },
  { value: 'stream', label: 'Stream' },
  { value: 'ReJSON-RL', label: 'JSON (RedisJSON module)' },
] as const;

export type NewKeyType = (typeof KEY_TYPES)[number]['value'];

/** The form of a new key: a key holds at least one element, so the form has the first one */
export interface NewKeyForm {
  name: string;
  type: NewKeyType;
  /** the string, the first element of a list, a member of a set or sorted set, a value of a hash or stream field */
  value: string;
  /** the name of the hash field or of the stream field */
  field: string;
  /** the score of the sorted set member */
  score: string;
  /** the id of the first stream entry */
  id: string;
  /** time to live in seconds, empty for no expiry */
  ttl: string;
}

export const EMPTY_NEW_KEY: NewKeyForm = {
  name: '',
  type: 'string',
  value: '',
  field: '',
  score: '0',
  id: '*',
  ttl: '',
};

/** The errors of the form by field; empty if it can be sent */
export function validateNewKey(form: NewKeyForm): Partial<Record<keyof NewKeyForm, string>> {
  const errors: Partial<Record<keyof NewKeyForm, string>> = {};
  if (form.name === '') errors.name = 'The key needs a name';
  if ((form.type === 'hash' || form.type === 'stream') && form.field === '') errors.field = 'The field needs a name';
  if (form.type === 'zset' && !SCORE_PATTERN.test(form.score.trim())) errors.score = 'Not a score';
  if (form.type === 'stream' && !STREAM_ID_PATTERN.test(form.id.trim())) errors.id = 'Not an entry ID';
  if (form.type === 'ReJSON-RL' && !isJson(form.value)) errors.value = 'Not valid JSON';
  if (form.ttl.trim() !== '' && parseTtl(form.ttl) === undefined) errors.ttl = 'Whole seconds, 1 or more';
  return errors;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Whole seconds of 1 or more, else undefined */
export function parseTtl(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const seconds = Number(trimmed);
  return seconds >= 1 && Number.isSafeInteger(seconds) ? seconds : undefined;
}

/** The value of the request that creates the key; the form must be valid */
export function toNewKeyValue(form: NewKeyForm): NewKeyValueInput {
  switch (form.type) {
    case 'string':
      return { type: 'string', value: form.value };
    case 'list':
      return { type: 'list', items: [{ value: form.value }] };
    case 'set':
      return { type: 'set', members: [{ member: form.value }] };
    case 'zset':
      return { type: 'zset', members: [{ member: form.value, score: form.score.trim() }] };
    case 'hash':
      return { type: 'hash', fields: [{ field: form.field, value: form.value }] };
    case 'stream':
      return { type: 'stream', id: form.id.trim(), fields: [{ name: form.field, value: form.value }] };
    case 'ReJSON-RL':
      return { type: 'ReJSON-RL', value: JSON.parse(form.value) as JsonValue };
  }
}
