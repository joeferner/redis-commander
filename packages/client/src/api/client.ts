import { createClient, type Client } from './api.gen';
import { sessionStore, type SessionStore } from './session';
import { urlPrefix } from './urlPrefix';

// The data access of the app: TanStack Query through the generated bindings (api.hooks.gen.ts) on this client.
// Components use the generated hooks (useValuesGetString, useKeysDeleteKey, ...) or the option factories; no
// hand-written fetch calls (ESLint forbids fetch in src/) and no hand-written API types.
//
// The paths of the generated client start with /api/v3. The base url is the url prefix of the server (empty without
// one) on the origin the page was loaded from: the server in production, the Vite dev server (which proxies /api)
// in development.

/**
 * A client that sends the session token of the store with each request. The header name is configurable on the
 * server (server.httpAuthHeaderName) and known only from the auth status, so it is added per request here and not
 * with the static `headers` option of the client.
 */
export function createApiClient(store: SessionStore, fetchFn: typeof fetch, baseUrl = ''): Client {
  return createClient({
    baseUrl,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      for (const [name, value] of Object.entries(store.headers())) {
        if (!headers.has(name)) headers.set(name, value);
      }
      return fetchFn(input, { ...init, headers });
    },
  });
}

// eslint-disable-next-line no-restricted-globals -- the one use of fetch: the generated client calls it
export const api = createApiClient(sessionStore, (input, init) => fetch(input, init), urlPrefix());
