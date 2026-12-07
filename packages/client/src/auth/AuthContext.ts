import { createContext, useContext } from 'react';

export interface Auth {
  /** true if the server requires a sign-in (http auth) */
  signInRequired: boolean;
  /** Ends the session and forgets the data of the cache */
  signOut: () => void;
}

export const AuthContext = createContext<Auth>({ signInRequired: false, signOut: () => undefined });

/** The sign-in settings of the server and the sign-out, for the parts of the app inside the AuthGate */
export function useAuth(): Auth {
  return useContext(AuthContext);
}
