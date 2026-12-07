import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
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

/** true for the answer of the server to a request without a valid session token */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof CovenixClientError && error.status === 401;
}

export interface QueryClientOptions {
  /** Called when a query or mutation is answered with 401: the session expired or was never there */
  onUnauthorized?: () => void;
}

/** The TanStack Query cache of the app. Mutations are never retried (the TanStack default): a write may have happened. */
export function createQueryClient(options: QueryClientOptions = {}): QueryClient {
  const onError = (error: unknown) => {
    if (isUnauthorized(error)) options.onUnauthorized?.();
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry: shouldRetry } },
  });
}
