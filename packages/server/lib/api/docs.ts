// The docs UI of the API v3: Scalar, rendering the OpenAPI document.
//
//   {urlPrefix}/api/docs              the page
//   {urlPrefix}/api/docs/scalar.js    the Scalar browser bundle, copied to build/docs by build-server.js
//
// Not covenix serveDocs: it loads the bundle from the installed @scalar/api-reference package, which brings ~480
// packages (~360 MB) into every installation. Scalar is a devDependency, only its bundle is shipped.
// TODO: use serveDocs once it can serve a vendored bundle: https://github.com/joeferner/covenix/issues/38

import fs from 'fs';
import path from 'path';
import type { Express } from 'express';
import { packageDir } from '../packageDir.js';
import { API_V3_PATH } from './index.js';

/** path of the docs UI below the url prefix */
export const API_DOCS_PATH = '/api/docs';

/** settings of Scalar: no requests to Scalar's services (telemetry, AI agent, MCP, fonts), no developer tools.
 *  The Content-Security-Policy would block these requests anyway (connect-src and font-src 'self').
 */
const SCALAR_CONFIGURATION = {
  telemetry: false,
  agent: { disabled: true },
  mcp: { disabled: true },
  withDefaultFonts: false,
  showDeveloperTools: 'never',
  documentDownloadType: 'json',
};

/** escapes a string for an HTML attribute value in double quotes */
function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** mounts the docs UI on the app, public like the OpenAPI document */
export function mountDocs(app: Express, urlPrefix: string): void {
  const bundle = path.join(packageDir, 'build', 'docs', 'scalar.js');
  const base = `${urlPrefix}${API_DOCS_PATH}`;
  const page =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Redis Commander API</title></head><body>' +
    `<script id="api-reference" data-url="${escapeAttribute(`${urlPrefix}${API_V3_PATH}/openapi.json`)}" ` +
    `data-configuration="${escapeAttribute(JSON.stringify(SCALAR_CONFIGURATION))}"></script>` +
    `<script src="${escapeAttribute(`${base}/scalar.js`)}"></script>` +
    '<noscript>The API documentation needs JavaScript. ' +
    `The OpenAPI document: <a href="${escapeAttribute(`${urlPrefix}${API_V3_PATH}/openapi.json`)}">openapi.json</a>` +
    '</noscript></body></html>';

  app.get(base, (_req, res) => {
    res.type('html').send(page);
  });
  app.get(`${base}/scalar.js`, (_req, res, next) => {
    // missing in a source checkout before the first build
    if (!fs.existsSync(bundle)) {
      next();
      return;
    }
    res.sendFile(bundle);
  });
}
