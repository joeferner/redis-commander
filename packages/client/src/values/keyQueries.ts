import type { QueryClient } from '@tanstack/react-query';
import type { KeyRef } from '../api/api.gen';

/** Reloads everything read of a key: its info and its value (all queries with the key in their args) */
export function invalidateKey(queryClient: QueryClient, key: KeyRef): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const args = query.queryKey[2] as { query?: Partial<KeyRef> } | undefined;
      const q = args?.query;
      return q?.connectionId === key.connectionId && q.key === key.key && q.keyEncoding === key.keyEncoding;
    },
  });
}
