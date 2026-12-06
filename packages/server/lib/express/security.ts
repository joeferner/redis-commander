// Security headers of all responses and the protection of the API against cross-site requests (CSRF).

import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** the Content-Security-Policy of the pages.
 *  The current UI needs 'unsafe-inline' (inline scripts, event handler attributes and styles of the EJS
 *  templates) and 'unsafe-eval' (ejs compiles its templates in the browser with new Function()). The policy
 *  still keeps scripts, styles and requests on the own origin, blocks plugins and <base> injection, and
 *  allows the redis.io command reference in the iframe of the CLI help only. Web workers may be created
 *  from blob: urls (jstree), only scripts already running in the page can create them.
 *
 *  @param frameAncestors value of the frame-ancestors directive: who may show redis commander in a frame
 */
function contentSecurityPolicy(frameAncestors: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    // jstree parses the tree data in a web worker created from a blob: url
    "worker-src 'self' blob:",
    'frame-src https://redis.io',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}

/** sets the security headers of all responses
 *
 *  @param frameAncestors value of the CSP directive frame-ancestors (config server.frameAncestors)
 */
function securityHeaders(frameAncestors: string): RequestHandler {
  const csp = contentSecurityPolicy(frameAncestors);
  return function (req: Request, res: Response, next: NextFunction): void {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // the export and import send a session token in the query string, do not pass urls to other sites
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    next();
  };
}

/** methods that must not change data, allowed from other sites */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** true if the request was sent by a page of another origin.
 *  Browsers send Sec-Fetch-Site with every request; older ones are checked with the Origin header
 *  against the Host. Requests without both headers (curl, scripts) are not sent by a browser page.
 */
function isCrossOrigin(req: Request): boolean {
  const fetchSite = req.get('Sec-Fetch-Site');
  if (fetchSite) {
    // "none": typed into the address bar or a bookmark
    return fetchSite !== 'same-origin' && fetchSite !== 'none';
  }
  const origin = req.get('Origin');
  if (!origin) return false;
  try {
    // req.host is the Host header (X-Forwarded-Host with "trust proxy"), with port
    return new URL(origin).host !== req.host;
  } catch {
    // "null" (sandboxed pages, file: urls) or an invalid value
    return true;
  }
}

/** rejects requests changing data (all methods except GET, HEAD, OPTIONS) sent by pages of other sites.
 *  Without http auth all routes are open: any web page visited could otherwise send a form to
 *  e.g. http://localhost:8081/apiv2/exec and run commands (CSRF). With http auth these requests fail
 *  already as the session token is never sent automatically (no cookies), checked anyway.
 */
function crossOriginProtection(req: Request, res: Response, next: NextFunction): void {
  if (!SAFE_METHODS.has(req.method) && isCrossOrigin(req)) {
    console.warn(
      `cross-origin ${req.method} request to ${req.originalUrl} rejected (Origin: ${req.get('Origin')}, ` +
        `Sec-Fetch-Site: ${req.get('Sec-Fetch-Site')})`,
    );
    res.status(403).end('Forbidden - cross-origin request');
    return;
  }
  next();
}

export { contentSecurityPolicy, crossOriginProtection, securityHeaders };
