import { sessionStore, type SessionStore } from './api/session';
import { AuthGate } from './auth/AuthGate';
import { Shell } from './shell/Shell';

/** `ssoToken`: the token of an identity provider the app was opened with (see auth/ssoToken.ts) */
export function App(props: { store?: SessionStore; ssoToken?: string | undefined }) {
  return (
    <AuthGate store={props.store ?? sessionStore} ssoToken={props.ssoToken}>
      <Shell />
    </AuthGate>
  );
}
