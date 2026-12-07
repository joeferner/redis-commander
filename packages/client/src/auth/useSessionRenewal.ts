import { useEffect } from 'react';
import { useCovenixClient } from '../api/api.hooks.gen';
import { isUnauthorized } from '../api/queryClient';
import type { SessionStore } from '../api/session';

/** The session token is valid for 60 seconds: renewed well before, so one failed renewal (network) does no harm */
export const RENEW_INTERVAL_MS = 40_000;

/**
 * Renews the session token while `enabled`: at the start (a session of the storage may be almost expired), every
 * RENEW_INTERVAL_MS and when the tab becomes visible again (browsers slow down the timers of hidden tabs). The
 * server answers 401 if the token expired anyway: the session ends and the app shows the sign-in.
 */
export function useSessionRenewal(store: SessionStore, enabled: boolean): void {
  const client = useCovenixClient();

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const renew = async () => {
      const current = store.get();
      if (!current) return;
      try {
        const tokens = await client.auth.renewSession();
        // not if the user signed out or in again meanwhile
        if (!stopped && store.get() === current) store.set({ headerName: current.headerName, tokens });
      } catch (error) {
        if (!stopped && isUnauthorized(error)) store.clear();
        // other errors (network): the next renewal tries again
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void renew();
    };

    void renew();
    const timer = setInterval(() => void renew(), RENEW_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [client, store, enabled]);
}
