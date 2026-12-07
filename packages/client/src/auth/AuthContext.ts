import { createContext, useContext } from 'react';

export interface Auth {
  /** true if the server requires a sign-in (http auth) */
  signInRequired: boolean;
  /** Ends the session and forgets the data of the cache */
  signOut: () => void;
  /**
   * A single use token for a url the browser opens itself (a download), which cannot send the session header:
   * renews the session for a fresh one. Undefined without a session (no sign-in required).
   */
  downloadToken: () => Promise<string | undefined>;
}

export const AuthContext = createContext<Auth>({
  signInRequired: false,
  signOut: () => undefined,
  downloadToken: () => Promise.resolve(undefined),
});

/** The sign-in settings of the server and the sign-out, for the parts of the app inside the AuthGate */
export function useAuth(): Auth {
  return useContext(AuthContext);
}
