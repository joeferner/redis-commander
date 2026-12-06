// The docs UI of the API v3: Scalar, rendering the OpenAPI document, served by covenix.
//
//   {urlPrefix}/api/docs                 the page
//   {urlPrefix}/api/docs/scalar.js       the Scalar browser bundle, copied to build/docs by build-server.js
//   {urlPrefix}/api/docs/openapi.json    the OpenAPI document the page renders (same as /api/v3/openapi.json)
//
// The bundle is vendored: the @scalar/api-reference package brings ~480 packages (~360 MB), it is a devDependency.

import fs from 'fs';
import path from 'path';
import express, { type Express } from 'express';
import type { Covenix } from 'covenix';
import { packageDir } from '../packageDir.js';

/** path of the docs UI below the url prefix */
export const API_DOCS_PATH = '/api/docs';

/** settings of Scalar on top of the privacy defaults of covenix (no telemetry, AI agent, MCP or fonts of Scalar):
 *  no developer tools, the document downloads as JSON */
const SCALAR_CONFIGURATION = {
  showDeveloperTools: 'never',
  documentDownloadType: 'json',
};

/** mounts the docs UI on the app, public like the OpenAPI document */
export function mountDocs(app: Express, api: Covenix, urlPrefix: string): void {
  const bundle = path.join(packageDir, 'build', 'docs', 'scalar.js');
  // missing in a source checkout before the first build
  if (!fs.existsSync(bundle)) {
    console.warn(`API docs not available, ${bundle} is missing (run the build)`);
    return;
  }
  const router = express.Router();
  api.serveDocs(router, API_DOCS_PATH, {
    bundle,
    title: 'Redis Commander API',
    configuration: SCALAR_CONFIGURATION,
  });
  app.use(urlPrefix || '/', router);
}
