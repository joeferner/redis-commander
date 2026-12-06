// The REST API v3, built with covenix: controllers with zod schemas, request and response validation, the OpenAPI
// document and the typed client generated from the same source. Mounted next to the legacy /apiv1 and /apiv2 routes.
//
//   {urlPrefix}/api/v3/...             the API (controllers are added in the following steps)
//   {urlPrefix}/api/v3/openapi.json    the OpenAPI document

import 'reflect-metadata';
import express, { type Express, type Request, type Response } from 'express';
import { Covenix, covenixErrorHandler, covenixNotFound } from 'covenix';
import { securitySchemes, type ApiAuthOptions } from './security.js';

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

/** mounts the API v3 and its OpenAPI document on the app, below the url prefix.
 *  The API routes are not behind the session check of the legacy routes, they declare their security scheme.
 *  All errors of the API are Problem Details: unknown routes (404, or 405 with Allow for a known path), errors of
 *  the controllers and of the body parsers mounted on the app before (status kept for 4xx), others as a plain 500
 *  (logged).
 */
export function mountApi(app: Express, api: Covenix, urlPrefix: string): void {
  const router = express.Router();
  api.mount(router);
  router.get(`${API_V3_PATH}/openapi.json`, (_req, res) => {
    res.json(api.swagger());
  });
  const notFound = covenixNotFound({ api });
  router.use(API_V3_PATH, (req: Request, res: Response, next) => {
    // covenixNotFound compares req.originalUrl with the API paths, without the url prefix the router is mounted on
    // TODO: remove once covenixNotFound handles a router below a prefix: https://github.com/joeferner/covenix/issues/55
    const originalUrl = req.originalUrl.slice(urlPrefix.length);
    notFound(Object.assign(Object.create(req) as Request, { originalUrl }), res, next);
  });
  app.use(urlPrefix || '/', router);
  // errors of the routes above and of the body parsers mounted on the app before them
  app.use(
    `${urlPrefix}${API_V3_PATH}`,
    covenixErrorHandler({
      all: true,
      onServerError: (err, req) => {
        console.error(`error in ${req.method} ${req.originalUrl}:`, err);
      },
    }),
  );
}
