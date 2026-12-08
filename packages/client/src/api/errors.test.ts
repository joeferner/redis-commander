import { describe, expect, it } from 'vitest';
import { CovenixClientError, CovenixClientValidationError } from './api.gen';
import { errorMessage } from './errors';

const answer = (status: number, body: unknown) => new CovenixClientError(status, body, new Headers());

describe('errorMessage', () => {
  it('shows the detail or the title of the problem the server answered', () => {
    expect(errorMessage(answer(404, { title: 'Not Found', detail: 'Connection not found' }))).toBe(
      'Connection not found',
    );
    expect(errorMessage(answer(403, { title: 'Read-only mode' }))).toBe('Read-only mode');
    expect(errorMessage(answer(502, 'Bad Gateway'))).toBe('The server answered with status 502');
  });

  it('explains network and contract errors', () => {
    expect(errorMessage(new TypeError('Failed to fetch'))).toBe('The server is not reachable');
    expect(errorMessage(new CovenixClientValidationError('response'))).toMatch(/reload the page/);
    expect(errorMessage(new Error('boom'))).toBe('boom');
  });
});
