import type { Query, QueryClient } from '@tanstack/react-query';
import type { KeyName } from '../api/api.gen';
import { queryKeys } from '../api/api.hooks.gen';
import { levelId } from './treeRows';

/** true for a query of a level of the key tree of the connection whose level id is accepted by `levels` */
export function isTreeQuery(query: Query, connectionId: string, levels: (id: string) => boolean): boolean {
  const [group, operation, args] = query.queryKey as [unknown, unknown, { query?: Record<string, unknown> }?];
  const q = args?.query;
  if (group !== queryKeys.keys.all[0] || operation !== 'getKeyTree' || q?.['connectionId'] !== connectionId) {
    return false;
  }
  const prefix: KeyName = {
    key: typeof q['prefix'] === 'string' ? q['prefix'] : '',
    keyEncoding: q['prefixEncoding'] === 'base64' ? 'base64' : 'utf8',
  };
  return levels(levelId(prefix));
}

/** Reloads the loaded levels of the key tree of a connection, e.g. after a key was created or removed */
export function invalidateKeyTree(queryClient: QueryClient, connectionId: string): Promise<void> {
  return queryClient.invalidateQueries({ predicate: (query) => isTreeQuery(query, connectionId, () => true) });
}

/** Reloads everything read of a connection (key tree, key details), e.g. after a command or an import changed keys */
export function invalidateConnection(queryClient: QueryClient, connectionId: string): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const args = query.queryKey[2] as { query?: { connectionId?: unknown } } | undefined;
      return args?.query?.connectionId === connectionId;
    },
  });
}
