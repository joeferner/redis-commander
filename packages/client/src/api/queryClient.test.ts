import { describe, expect, it } from 'vitest';
import { CovenixClientError, CovenixClientValidationError } from './api.gen';
import { createQueryClient, shouldRetry } from './queryClient';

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

describe('createQueryClient', () => {
  it('reports 401 answers of queries and mutations, not other errors', async () => {
    let unauthorized = 0;
    const client = createQueryClient({ onUnauthorized: () => unauthorized++ });
    const fail = (error: Error) => () => Promise.reject(error);
    await client.fetchQuery({ queryKey: ['a'], queryFn: fail(answer(401)) }).catch(() => undefined);
    await client.fetchQuery({ queryKey: ['b'], queryFn: fail(answer(404)) }).catch(() => undefined);
    await client
      .getMutationCache()
      .build(client, { mutationFn: fail(answer(401)) })
      .execute(undefined)
      .catch(() => undefined);
    expect(unauthorized).toBe(2);
  });
});
