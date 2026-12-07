import { sessionStore, type SessionStore } from './api/session';
import { AuthGate } from './auth/AuthGate';
import { Shell } from './shell/Shell';

export function App(props: { store?: SessionStore }) {
  return (
    <AuthGate store={props.store ?? sessionStore}>
      <Shell />
    </AuthGate>
  );
}
