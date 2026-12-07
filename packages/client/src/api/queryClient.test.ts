import { describe, expect, it } from 'vitest';
import { CovenixClientError, CovenixClientValidationError } from './api.gen';
import { shouldRetry } from './queryClient';

const answer = (status: number) => new CovenixClientError(status, {}, new Headers());

describe('shouldRetry', () => {
  it('retries network errors and 5xx answers twice', () => {
    for (const error of [new TypeError('Failed to fetch'), answer(500), answer(503)]) {
      expect([0, 1, 2].map((failures) => shouldRetry(failures, error))).toEqual([true, true, false]);
    }
  });

  it('does not retry 4xx answers and responses that do not match the contract', () => {
    for (const error of [
      answer(400),
      answer(401),
      answer(404),
      answer(409),
      new CovenixClientValidationError('response'),
    ]) {
      expect(shouldRetry(0, error)).toBe(false);
    }
  });
});
