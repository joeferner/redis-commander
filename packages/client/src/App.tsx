import { useEffect, useState } from 'react';
import type { AuthStatus } from './api/api.gen';
import { api } from './api/client';

// Placeholder until the app shell: shows that the client reaches the API v3
export function App() {
  const [status, setStatus] = useState<AuthStatus>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api.auth.getAuthStatus().then(setStatus, (err: unknown) => setError(String(err)));
  }, []);

  return (
    <main>
      <h1>Redis Commander</h1>
      {error && <p role="alert">API not reachable: {error}</p>}
      {status && <p>API v3 reachable, sign-in {status.signInRequired ? 'required' : 'not required'}.</p>}
    </main>
  );
}
