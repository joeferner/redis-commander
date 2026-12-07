import { useSyncExternalStore } from 'react';
import type { SessionTokens } from './api.gen';

/** The session of the http auth: the tokens of the last sign-in or renewal and the header to send them in */
export interface Session {
  /** The header of the session token (server.httpAuthHeaderName, from the auth status) */
  headerName: string;
  tokens: SessionTokens;
}

/** Where a session is kept; the browser's sessionStorage in the app */
export type SessionStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const STORAGE_KEY = 'redisCommander.session';

/**
 * Holds the session of the http auth. It is kept in the sessionStorage of the tab, like the old UI did: a reload keeps
 * the session while the token is valid (60 seconds, renewed while the app runs), closing the tab ends it. The session
 * token is short lived and only the server can renew it, so storing it in the tab does not extend it.
 */
export class SessionStore {
  private readonly storage: SessionStorageLike | undefined;
  private session: Session | null;
  private readonly listeners = new Set<() => void>();

  constructor(storage: SessionStorageLike | undefined) {
    this.storage = storage;
    this.session = this.load();
  }

  get = (): Session | null => this.session;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set(session: Session | null): void {
    this.session = session;
    try {
      if (session) {
        this.storage?.setItem(STORAGE_KEY, JSON.stringify(session));
      } else {
        this.storage?.removeItem(STORAGE_KEY);
      }
    } catch {
      // storage full or disabled: the session lasts until the page is closed
    }
    for (const listener of this.listeners) listener();
  }

  /** Signs out: forgets the tokens (they expire on the server within 60 seconds) */
  clear(): void {
    if (this.session) this.set(null);
  }

  /** The header of the session token for a request, empty without a session */
  headers(): Record<string, string> {
    return this.session ? { [this.session.headerName]: `Bearer ${this.session.tokens.bearerToken}` } : {};
  }

  private load(): Session | null {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<Session> | null;
      const bearerToken = value?.tokens?.bearerToken;
      const queryToken = value?.tokens?.queryToken;
      if (typeof value?.headerName !== 'string' || typeof bearerToken !== 'string' || typeof queryToken !== 'string') {
        return null;
      }
      return { headerName: value.headerName, tokens: { bearerToken, queryToken } };
    } catch {
      return null;
    }
  }
}

/** The session of the app */
export const sessionStore = new SessionStore(typeof sessionStorage === 'undefined' ? undefined : sessionStorage);

/** The current session; re-renders when it changes */
export function useSession(store: SessionStore = sessionStore): Session | null {
  return useSyncExternalStore(store.subscribe, store.get);
}
