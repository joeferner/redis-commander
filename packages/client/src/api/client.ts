import { createClient } from './api.gen';

// The data access of the app: TanStack Query through the generated bindings (api.hooks.gen.ts) on this client.
// Components use the generated hooks (useValuesGetString, useKeysDeleteKey, ...) or the option factories; no
// hand-written fetch calls (ESLint forbids fetch in src/) and no hand-written API types.
//
// The paths of the generated client start with /api/v3. An empty base url sends them to the origin the page
// was loaded from: the server in production, the Vite dev server (which proxies /api) in development.
// TODO: prefix with server.urlPrefix (Phase 5 item "Respect urlPrefix")
export const api = createClient({ baseUrl: '' });
