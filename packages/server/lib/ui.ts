// The React client (packages/client) at {urlPrefix}/ui/, next to the old UI at {urlPrefix}/ until that is removed.
//
// The client is built with relative asset urls (Vite base "./"), so the same build works below any url prefix. Its
// index.html gets the url prefix in a meta tag: the client sends its API requests to {urlPrefix}/api/v3/...
//
// Where the build is found:
//   - client/ in the package (npm package and Docker image, copied there by prepack and the Dockerfile)
//   - packages/client/dist of the workspace (development, after `npm run build`)

import fs from 'fs';
import path from 'path';
import express, { type Express, type Request, type Response } from 'express';
import { packageDir } from './packageDir.js';

/** the path of the client below the url prefix */
export const UI_PATH = '/ui';

/** the name of the meta tag with the url prefix, read by the client (packages/client/src/api/urlPrefix.ts) */
const URL_PREFIX_META = 'redis-commander-url-prefix';

/** the directory of the client build, undefined if it is not built */
export function findUiDir(): string | undefined {
  const candidates = [path.join(packageDir, 'client'), path.join(packageDir, '..', 'client', 'dist')];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));
}

function escapeAttribute(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** the index.html of the client with the url prefix in its head */
export function injectUrlPrefix(html: string, urlPrefix: string): string {
  const meta = `<meta name="${URL_PREFIX_META}" content="${escapeAttribute(urlPrefix)}" />`;
  return html.replace(/<head>/i, (head) => `${head}\n    ${meta}`);
}

/**
 * serves the client at {urlPrefix}/ui/; without a build (uiDir null) the path answers 404 with a hint
 *
 * @param uiDir the directory of the client build, default the one found by findUiDir()
 */
export function mountUi(app: Express, urlPrefix: string, uiDir: string | null = findUiDir() ?? null): void {
  const base = `${urlPrefix}${UI_PATH}`;

  // relative asset urls need the trailing slash: {urlPrefix}/ui -> {urlPrefix}/ui/
  app.get(base, (req: Request, res: Response, next) => {
    if (req.path.endsWith('/')) {
      next();
      return;
    }
    const query = req.originalUrl.indexOf('?');
    res.redirect(301, `${base}/${query >= 0 ? req.originalUrl.slice(query) : ''}`);
  });

  if (!uiDir) {
    app.use(base, (_req: Request, res: Response) => {
      res.status(404).type('text').send('The web client is not built: run "npm run build" in the workspace root.');
    });
    return;
  }

  // read on each request: a new build of the client is served without a restart of the server
  const sendIndex = async (_req: Request, res: Response) => {
    const index = injectUrlPrefix(await fs.promises.readFile(path.join(uiDir, 'index.html'), 'utf8'), urlPrefix);
    // a new build changes the asset names in index.html: always revalidate it
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(index);
  };
  app.get([`${base}/`, `${base}/index.html`], sendIndex);
  // the asset names contain a hash of their content: cached for long
  app.use(
    `${base}/assets`,
    express.static(path.join(uiDir, 'assets'), { immutable: true, maxAge: '1y', index: false }),
  );
  app.use(base, express.static(uiDir, { index: false }));
}
