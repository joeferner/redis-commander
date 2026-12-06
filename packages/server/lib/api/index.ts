// The REST API v3, built with covenix: controllers with zod schemas, request and response validation, the OpenAPI
// document and the typed client generated from the same source. Mounted next to the legacy /apiv1 and /apiv2 routes.
//
//   {urlPrefix}/api/v3/...             the API (controllers are added in the following steps)
//   {urlPrefix}/api/v3/openapi.json    the OpenAPI document

import 'reflect-metadata';
import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { Covenix, CovenixError, SecurityError, covenixErrorHandler } from 'covenix';
import { securitySchemes, type ApiAuthOptions } from './security.js';
import { STATUS_CODES } from 'node:http';

/** base path of the API v3, below the url prefix */
export const API_V3_PATH = '/api/v3';

/** the covenix instance with all controllers of the API v3 */
export function createApi(version: string, urlPrefix: string, auth: ApiAuthOptions): Covenix {
  return new Covenix({
    security: securitySchemes(auth),
    info: {
      title: 'Redis Commander API',
      version,
      description: 'REST API of Redis Commander. The legacy routes /apiv1 and /apiv2 are not part of it.',
    },
    // the paths of the document start with /api/v3, the url prefix of the installation is the server url:
    // the document and the generated client do not depend on the configured url prefix
    ...(urlPrefix ? { servers: [{ url: urlPrefix }] } : {}),
  });
}

/** an RFC 9457 Problem Details response for errors that are not raised by covenix */
function sendProblem(res: Response, status: number, detail?: string): void {
  const title = STATUS_CODES[status] ?? 'Error';
  res
    .status(status)
    .type('application/problem+json')
    .json({ type: 'about:blank', title, status, ...(detail && detail !== title ? { detail } : {}) });
}

/** errors of the API v3 as Problem Details, also the ones covenixErrorHandler passes on: errors of the body parser
 *  (invalid JSON, body too large) with their status, all others as 500 without details (logged).
 *  TODO: replace with covenix once it renders all errors: https://github.com/joeferner/covenix/issues/35
 */
const apiErrorHandler: ErrorRequestHandler = function (err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = (err as { status?: unknown }).status;
  // http-errors of express (body parser): the message is meant for the client if "expose" is set
  if (typeof status === 'number' && status >= 400 && status < 500 && !(err instanceof CovenixError)) {
    const expose = (err as { expose?: boolean }).expose;
    sendProblem(res, status, expose ? (err as Error).message : undefined);
    return;
  }
  console.error(`error in ${req.method} ${req.originalUrl}:`, err);
  sendProblem(res, 500);
};

/** server errors raised by covenix (a response that does not match its @Returns schema): covenixErrorHandler would
 *  send the zod issues of the response to the client, log them and answer with a plain 500 instead.
 *  TODO: remove once covenix logs/hides them itself: https://github.com/joeferner/covenix/issues/34
 */
const covenixServerErrorHandler: ErrorRequestHandler = function (err: unknown, req: Request, res: Response, next) {
  // RFC 6750: a 401 of a bearer token names the scheme (a SecurityError cannot carry headers, covenix#45)
  if (err instanceof SecurityError && err.status === 401 && !res.headersSent) {
    res.set('WWW-Authenticate', 'Bearer realm="Redis Commander"');
  }
  if (err instanceof CovenixError && err.status >= 500 && !res.headersSent) {
    console.error(`error in ${req.method} ${req.originalUrl}:`, err);
    sendProblem(res, err.status);
    return;
  }
  next(err);
};

/** mounts the API v3 and its OpenAPI document on the app, below the url prefix.
 *  The API routes are not behind the session check of the legacy routes, they declare their security scheme.
 */
export function mountApi(app: Express, api: Covenix, urlPrefix: string): void {
  const router = express.Router();
  // covenix only adds routes (router.get, router.post, ...), a Router works the same as an app.
  // TODO: remove the cast once covenix accepts a Router: https://github.com/joeferner/covenix/issues/36
  api.mount(router as unknown as Express);
  router.get(`${API_V3_PATH}/openapi.json`, (_req, res) => {
    res.json(api.swagger());
  });
  // unknown routes and methods of the API answer with Problem Details instead of the HTML error page
  router.use(API_V3_PATH, (req, res) => {
    sendProblem(res, 404, `no route ${req.method} ${req.baseUrl}${req.path}`);
  });
  app.use(urlPrefix || '/', router);
  // errors of the routes above and of the body parsers mounted on the app before them
  app.use(`${urlPrefix}${API_V3_PATH}`, covenixServerErrorHandler, covenixErrorHandler(), apiErrorHandler);
}
