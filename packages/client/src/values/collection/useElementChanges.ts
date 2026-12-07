import { useQueryClient } from '@tanstack/react-query';
import type { KeyRef } from '../../api/api.gen';
import { invalidateKeyTree } from '../../keys/keyTreeQueries';
import { invalidateKey } from '../keyQueries';

/**
 * What follows a change of an element: the dialog closes and the key (info and loaded pages) reloads. The key tree
 * reloads too when the key may have been removed with its last element.
 */
export function useElementChanges(keyRef: KeyRef, close: () => void) {
  const queryClient = useQueryClient();
  return {
    saved: async () => {
      close();
      await invalidateKey(queryClient, keyRef);
    },
    deleted: async (lastElement: boolean) => {
      close();
      await Promise.all([
        invalidateKey(queryClient, keyRef),
        lastElement ? invalidateKeyTree(queryClient, keyRef.connectionId) : undefined,
      ]);
    },
  };
}
