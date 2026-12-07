// The REST API v3, built with covenix: controllers with zod schemas, request and response validation, the OpenAPI
// document and the typed client generated from the same source. Mounted next to the legacy /apiv1 and /apiv2 routes.
//
//   {urlPrefix}/api/v3/...             the API: controllers in lib/api/controllers
//   {urlPrefix}/api/v3/openapi.json    the OpenAPI document

import 'reflect-metadata';
import bytes from 'bytes';
import config from 'config';
import express, { type Express } from 'express';
import { Covenix, covenixErrorHandler, covenixNotFound } from 'covenix';
import { SESSION_SCHEME, securitySchemes, type ApiAuthOptions } from './security.js';
import { AuthController } from './controllers/auth.js';
import { ConfigController } from './controllers/config.js';
import { ConnectionsController } from './controllers/connections.js';
import { ExecController } from './controllers/exec.js';
import { ImportExportController } from './controllers/importExport.js';
import { ServerController } from './controllers/server.js';
import { HashController } from './controllers/hash.js';
import { KeysController } from './controllers/keys.js';
import { ListController } from './controllers/list.js';
import { ReJsonController } from './controllers/rejson.js';
import { SetController } from './controllers/set.js';
import { StreamController } from './controllers/stream.js';
import { StringController } from './controllers/string.js';
import { ZSetController } from './controllers/zset.js';

/** base path of the API v3, below the url prefix */
export const API_V3_PATH = '/api/v3';

/** the covenix instance with all controllers of the API v3 */
export function createApi(version: string, urlPrefix: string, auth: ApiAuthOptions): Covenix {
  const api = new Covenix({
    security: securitySchemes(auth),
    // routes without @Security require the session token, public ones opt out with @Public()
    defaultSecurity: [SESSION_SCHEME],
    // uploads (the import): one file, at most server.clientMaxBodySize bytes like the bodies of the legacy routes
    multipart: {
      limits: { files: 1, fileSize: bytes.parse(config.get<string | number>('server.clientMaxBodySize')) ?? undefined },
    },
    info: {
      title: 'Redis Commander API',
      version,
      description: 'REST API of Redis Commander. The legacy routes /apiv1 and /apiv2 are not part of it.',
    },
    // the paths of the document start with /api/v3, the url prefix of the installation is the server url:
    // the document and the generated client do not depend on the configured url prefix
    ...(urlPrefix ? { servers: [{ url: urlPrefix }] } : {}),
  });
  api.group(API_V3_PATH, (v3) =>
    v3
      .register(new AuthController(auth))
      .register(new ConfigController())
      .register(new ConnectionsController())
      .register(new ServerController())
      .register(new KeysController())
      .register(new StringController())
      .register(new ReJsonController())
      .register(new ListController())
      .register(new SetController())
      .register(new ZSetController())
      .register(new HashController())
      .register(new StreamController())
      .register(new ExecController())
      .register(new ImportExportController()),
  );
  return api;
}

/** mounts the API v3 and its OpenAPI document on the app, below the url prefix.
 *  The API routes are not behind the session check of the legacy routes, they declare their security scheme.
 *  All errors of the API are Problem Details: unknown routes (404, or 405 with Allow for a known path), errors of
 *  the controllers and of the body parsers mounted on the app before (status kept for 4xx), others as a plain 500
 *  (logged).
 */
export function mountApi(app: Express, api: Covenix, urlPrefix: string): void {
  const router = express.Router();
  // a known path with another method is 405 with Allow (OPTIONS 204), matched relative to the router
  api.mount(router, { methodNotAllowed: true });
  router.get(`${API_V3_PATH}/openapi.json`, (_req, res) => {
    res.json(api.swagger());
  });
  router.use(API_V3_PATH, covenixNotFound());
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
