// The legacy JSON routes replaced by the API v3 (/apiv1, /apiv2, the connection, config, sign-in and export/import
// routes of the old UI) are deprecated: they answer with the headers of RFC 9745 and are removed in a later major
// version.

import type { RequestHandler } from 'express';

/** the date the legacy routes were deprecated (2026-12-08, release 1.0.0-beta.1), as a structured field date (seconds since the epoch) */
const DEPRECATED_SINCE = Date.UTC(2026, 11, 8) / 1000;

/** middleware of a deprecated route: Deprecation header with the date, Link to the API docs with the replacement */
export function deprecated(urlPrefix: string): RequestHandler {
  const link = `<${urlPrefix}/api/docs>; rel="deprecation"; type="text/html"`;
  return function (_req, res, next) {
    res.setHeader('Deprecation', `@${DEPRECATED_SINCE}`);
    res.append('Link', link);
    next();
  };
}
