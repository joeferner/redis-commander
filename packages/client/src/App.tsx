import { useAuthGetAuthStatus } from './api/api.hooks.gen';

// Placeholder until the app shell: shows that the client reaches the API v3
export function App() {
  const status = useAuthGetAuthStatus();

  return (
    <main>
      <h1>Redis Commander</h1>
      {status.isError && <p role="alert">API not reachable: {String(status.error)}</p>}
      {status.data && <p>API v3 reachable, sign-in {status.data.signInRequired ? 'required' : 'not required'}.</p>}
    </main>
  );
}
