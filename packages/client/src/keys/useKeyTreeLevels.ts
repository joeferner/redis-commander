import { useQueries } from '@tanstack/react-query';
import type { KeyName } from '../api/api.gen';
import { keysGetKeyTreeQueryOptions, useCovenixClient } from '../api/api.hooks.gen';
import type { LevelState } from './treeRows';

/** Entries per request of a level */
export const PAGE_SIZE = 500;

export interface LevelRequest {
  id: string;
  prefix: KeyName;
  /** number of pages to load, from 1 */
  pages: number;
}

/**
 * Loads the pages of the levels of the tree: one query per page, so the levels can be many and change (TanStack has
 * no hook for a varying number of infinite queries). The tree is read with SCAN on the server: it is not reloaded
 * on its own (window focus, reconnect), only by "Refresh" or after a change.
 */
export function useKeyTreeLevels(connectionId: string, levels: LevelRequest[], pageSize: number) {
  const client = useCovenixClient();
  const pages = levels.flatMap((level) => Array.from({ length: level.pages }, (_, index) => ({ level, index })));
  const results = useQueries({
    queries: pages.map(({ level, index }) =>
      keysGetKeyTreeQueryOptions(
        client,
        {
          query: {
            connectionId,
            prefix: level.prefix.key,
            prefixEncoding: level.prefix.keyEncoding,
            offset: index * pageSize,
            limit: pageSize,
          },
        },
        { staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false },
      ),
    ),
  });

  const states = new Map<string, LevelState>();
  const retries = new Map<string, () => void>();
  pages.forEach(({ level }, index) => {
    const result = results[index];
    const state = states.get(level.id) ?? { pages: [], error: null };
    state.pages.push(result?.data);
    if (result?.isError && !state.error) state.error = result.error;
    states.set(level.id, state);
    if (result?.isError) {
      const previous = retries.get(level.id);
      retries.set(level.id, () => {
        previous?.();
        void result.refetch();
      });
    }
  });
  return { states, retries };
}
