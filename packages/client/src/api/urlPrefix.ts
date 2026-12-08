/** the name of the meta tag the server puts the url prefix in (packages/server/lib/ui.ts) */
const URL_PREFIX_META = 'redis-commander-url-prefix';

/**
 * The url prefix of the server (server.urlPrefix, e.g. "/rc"; "" without one): the API is at {prefix}/api/v3. The
 * server puts it into index.html; the Vite dev server does not, there the API is at /api/v3 of its own origin.
 */
export function urlPrefix(doc: Document = document): string {
  const content = doc.querySelector(`meta[name="${URL_PREFIX_META}"]`)?.getAttribute('content') ?? '';
  return content.replace(/\/+$/, '');
}
