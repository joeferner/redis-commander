import { createClient } from './api.gen';

// The paths of the generated client start with /api/v3. An empty base url sends them to the origin the page
// was loaded from: the server in production, the Vite dev server (which proxies /api) in development.
// TODO: prefix with server.urlPrefix (Phase 5 item "Respect urlPrefix")
export const api = createClient({ baseUrl: '' });
