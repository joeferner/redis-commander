import { QueryClient } from '@tanstack/react-query';
import { CovenixClientError, CovenixClientValidationError } from './api.gen';

/**
 * Retries a failed query at most twice, and only if a retry can help: network errors and 5xx answers. A 4xx answer
 * (missing key, wrong type, signed out, invalid request) or a response that does not match the contract fails at once.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2 || error instanceof CovenixClientValidationError) {
    return false;
  }
  return !(error instanceof CovenixClientError) || error.status >= 500;
}

/** The TanStack Query cache of the app. Mutations are never retried (the TanStack default): a write may have happened. */
export function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: shouldRetry } } });
}
