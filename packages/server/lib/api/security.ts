// Authentication and read-only mode of the API v3.
//
// - security scheme "session": the session token of the http auth (a JWT, see express/sessionTokens.ts) sent as
//   "Bearer <token>" in the header server.httpAuthHeaderName (default Authorization). Without http auth all
//   requests pass. The OpenAPI document of an installation describes its header; the scheme name is the same
//   everywhere, so the generated client does not depend on the configuration.
// - read-only mode (redis.readOnly): write operations answer 403.
//
// Controllers use the decorators: @Authenticated() on the class, @Writes() on each operation that changes data.

import type { RequestHandler } from 'express';
import { CovenixError, Returns, SecurityError, Security, Use, apiKey, bearer, type SecurityConfig } from 'covenix';
import { appLocals } from '../express/middlewares.js';
import { jwtDecodeSession } from '../express/sessionTokens.js';
import { ProblemDetails } from './schemas/index.js';

/** name of the security scheme of the session token */
export const SESSION_SCHEME = 'session';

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

/** the security schemes of the API: "session" */
export function securitySchemes(options: ApiAuthOptions): SecurityConfig {
  const handler = async (req: Parameters<RequestHandler>[0]): Promise<SessionPrincipal> => {
    if (options.disabled) return { authenticated: false };
    const [type, token, ...rest] = (req.get(options.headerName) ?? '').trim().split(/\s+/);
    if (!/^Bearer$/i.test(type ?? '') || !token || rest.length > 0) {
      throw new SecurityError(401, `Missing session token: send "${options.headerName}: Bearer <token>"`);
    }
    const claims = await jwtDecodeSession(options.jwtSecret, token);
    // single use tokens are for urls only (downloads), not for the header
    if (!claims || claims['singleUse']) throw new SecurityError(401, 'Session token invalid or expired');
    return { authenticated: true };
  };

  const description =
    'Session token from the sign-in, valid for 60 seconds, sent as "Bearer <token>". ' +
    'Only checked if http auth is configured.';
  const scheme =
    options.headerName.toLowerCase() === 'authorization'
      ? bearer(handler, { bearerFormat: 'JWT' })
      : apiKey({ in: 'header', name: options.headerName }, handler);
  scheme.scheme.description = description;
  return { [SESSION_SCHEME]: scheme };
}

/** rejects the request in read-only mode, runs after the authentication */
export const readOnlyGuard: RequestHandler = function (req, _res, next) {
  if (appLocals(req.app).redisReadOnly) {
    next(new CovenixError(403, 'Redis Commander is in read-only mode, data cannot be changed'));
    return;
  }
  next();
};

/** class or method decorator: requires the session token (if http auth is configured), documents the 401.
 *  TODO: compose with covenix applyDecorators() once available: https://github.com/joeferner/covenix/issues/44
 *  TODO: document the 401/403 as application/problem+json: https://github.com/joeferner/covenix/issues/43
 */
export function Authenticated(): ClassDecorator & MethodDecorator {
  const security = Security(SESSION_SCHEME);
  const unauthorized = Returns(401, ProblemDetails, { description: 'Missing, invalid or expired session token' });
  return function (target: object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) {
    if (propertyKey === undefined) {
      (security as ClassDecorator)(target as never);
      (unauthorized as ClassDecorator)(target as never);
    } else {
      (security as MethodDecorator)(target, propertyKey, descriptor!);
      (unauthorized as MethodDecorator)(target, propertyKey, descriptor!);
    }
  };
}

/** method decorator of operations changing data: rejected in read-only mode, documents the 403 */
export function Writes(): MethodDecorator {
  const guard = Use(readOnlyGuard) as MethodDecorator;
  const forbidden = Returns(403, ProblemDetails, { description: 'Redis Commander is in read-only mode' });
  return function (target, propertyKey, descriptor) {
    guard(target, propertyKey, descriptor);
    (forbidden as MethodDecorator)(target, propertyKey, descriptor);
  };
}
