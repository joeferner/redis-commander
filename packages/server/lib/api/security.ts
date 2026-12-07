// Authentication and read-only mode of the API v3.
//
// - security scheme "session": the session token of the http auth (a JWT, see express/sessionTokens.ts) sent as
//   "Bearer <token>" in the header server.httpAuthHeaderName (default Authorization). Without http auth all
//   requests pass. The OpenAPI document of an installation describes its header; the scheme name is the same
//   everywhere, so the generated client does not depend on the configuration.
// - security scheme "downloadToken": a single use token in the query parameter "token", for urls a browser opens
//   without a header (downloads). The "session" scheme rejects single use tokens, this one session tokens: they do
//   not end up in urls (logs, browser history).
// - read-only mode (redis.readOnly): write operations answer 403.
//
// Every route requires the session token (default security of the API, see createApi), routes without it opt out
// with @Public(). Controllers use the decorators: @Authenticated() on the class (documents the 401; or
// @Downloadable() on downloads), @Writes() on each operation that changes data.

import type { Request, RequestHandler } from 'express';
import {
  CovenixError,
  ReturnsProblem,
  SecurityError,
  Security,
  Use,
  apiKey,
  applyDecorators,
  bearer,
  type SecurityConfig,
} from 'covenix';
import { appLocals } from '../express/middlewares.js';
import { jwtDecodeSession } from '../express/sessionTokens.js';

/** name of the security scheme of the session token */
export const SESSION_SCHEME = 'session';

/** name of the security scheme of the single use token in the query string */
export const DOWNLOAD_SCHEME = 'downloadToken';

/** query parameter of the single use token */
const DOWNLOAD_TOKEN_PARAM = 'token';

/** realm of the WWW-Authenticate challenge of a 401 */
const REALM = 'Redis Commander';

/** http auth settings of the app */
export interface ApiAuthOptions {
  /** true if no http auth is configured: all requests pass */
  disabled: boolean;
  /** header with "Bearer <token>" (server.httpAuthHeaderName) */
  headerName: string;
  /** secret the session tokens are signed with */
  jwtSecret: string;
}

/** what @Principal() injects */
export interface SessionPrincipal {
  /** false if no http auth is configured */
  authenticated: boolean;
}

/** the principal of the session token of the request: rejects with a 401 SecurityError for a missing, invalid or
 *  expired token. Without http auth all requests pass, unauthenticated.
 */
export async function sessionPrincipal(req: Request, options: ApiAuthOptions): Promise<SessionPrincipal> {
  if (options.disabled) return { authenticated: false };
  const [type, token, ...rest] = (req.get(options.headerName) ?? '').trim().split(/\s+/);
  if (!/^Bearer$/i.test(type ?? '') || !token || rest.length > 0) {
    throw new SecurityError(401, `Missing session token: send "${options.headerName}: Bearer <token>"`);
  }
  const claims = await jwtDecodeSession(options.jwtSecret, token);
  // single use tokens are for urls only (downloads), not for the header
  if (!claims || claims['singleUse']) throw new SecurityError(401, 'Session token invalid or expired');
  return { authenticated: true };
}

/** the principal of the single use token in the query string: rejects with a 401 SecurityError for a missing,
 *  invalid, expired or used token and for session tokens. Without http auth all requests pass, unauthenticated.
 */
export async function downloadPrincipal(req: Request, options: ApiAuthOptions): Promise<SessionPrincipal> {
  if (options.disabled) return { authenticated: false };
  const token = req.query[DOWNLOAD_TOKEN_PARAM];
  if (typeof token !== 'string' || token === '') {
    throw new SecurityError(401, `Missing single use token: send the query parameter "${DOWNLOAD_TOKEN_PARAM}"`);
  }
  // claims the single use token: it is invalid the second time
  const claims = await jwtDecodeSession(options.jwtSecret, token);
  if (!claims?.['singleUse']) throw new SecurityError(401, 'Single use token invalid, expired or used');
  return { authenticated: true };
}

/** the security schemes of the API: "session" and "downloadToken" */
export function securitySchemes(options: ApiAuthOptions): SecurityConfig {
  const handler = (req: Request): Promise<SessionPrincipal> => sessionPrincipal(req, options);

  const description =
    'Session token from the sign-in, valid for 60 seconds, sent as "Bearer <token>". ' +
    'Only checked if http auth is configured.';
  // RFC 6750: a 401 names the scheme, also for the configured header (it carries "Bearer <token>" too)
  const scheme =
    options.headerName.toLowerCase() === 'authorization'
      ? bearer(handler, { bearerFormat: 'JWT', realm: REALM, description })
      : apiKey({ in: 'header', name: options.headerName }, handler, {
          challenge: `Bearer realm="${REALM}"`,
          description,
        });

  const download = apiKey(
    { in: 'query', name: DOWNLOAD_TOKEN_PARAM },
    (req: Request) => downloadPrincipal(req, options),
    {
      description:
        'Single use token (queryToken of the sign-in and the renewal) in the query string, for downloads the browser ' +
        'opens without a header. Valid once, for 60 seconds. Only checked if http auth is configured.',
    },
  );
  return { [SESSION_SCHEME]: scheme, [DOWNLOAD_SCHEME]: download };
}

/** rejects the request in read-only mode, runs after the authentication */
export const readOnlyGuard: RequestHandler = function (req, _res, next) {
  if (appLocals(req.app).redisReadOnly) {
    next(new CovenixError(403, 'Redis Commander is in read-only mode, data cannot be changed'));
    return;
  }
  next();
};

/** class or method decorator: requires the session token (if http auth is configured), documents the 401 */
export function Authenticated(): ClassDecorator & MethodDecorator {
  return applyDecorators(
    Security(SESSION_SCHEME),
    ReturnsProblem(401, { description: 'Missing, invalid or expired session token' }),
  );
}

/** method decorator of downloads: the session token in the header, or a single use token in the query string (a
 *  browser download cannot send a header); documents the 401
 */
export function Downloadable(): MethodDecorator {
  return applyDecorators(
    Security(SESSION_SCHEME),
    Security(DOWNLOAD_SCHEME),
    ReturnsProblem(401, { description: 'Missing, invalid or expired session token or single use token' }),
  );
}

/** method decorator of operations changing data: rejected in read-only mode, documents the 403 */
export function Writes(): MethodDecorator {
  return applyDecorators(
    Use(readOnlyGuard),
    ReturnsProblem(403, { description: 'Redis Commander is in read-only mode' }),
  );
}
