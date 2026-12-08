import type { Query, QueryClient } from '@tanstack/react-query';
import type { KeyRef } from '../api/api.gen';

/** true for a query with the key in its args: its info and its value */
function isKeyQuery(query: Query, key: KeyRef): boolean {
  const args = query.queryKey[2] as { query?: Partial<KeyRef> } | undefined;
  const q = args?.query;
  return q?.connectionId === key.connectionId && q.key === key.key && q.keyEncoding === key.keyEncoding;
}

/** Reloads everything read of a key: its info and its value (all queries with the key in their args) */
export function invalidateKey(queryClient: QueryClient, key: KeyRef): Promise<void> {
  return queryClient.invalidateQueries({ predicate: (query) => isKeyQuery(query, key) });
}

/** Drops everything read of a key that is gone (deleted, renamed): reloading it would only answer 404 */
export function removeKey(queryClient: QueryClient, key: KeyRef): void {
  queryClient.removeQueries({ predicate: (query) => isKeyQuery(query, key) });
}
