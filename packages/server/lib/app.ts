import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as myUtils from './util.js';
import partials from 'express-partials';
import crypto from 'crypto';
import { createRequire } from 'module';
import config from 'config';
import routes from './routes/index.js';
import { deprecated } from './express/deprecation.js';
import { packageDir } from './packageDir.js';
import { appLocals } from './express/middlewares.js';
import { jwtVerify, signSessionTokens } from './express/sessionTokens.js';
import { checkCredentials, ssoEnabled, verifySsoToken } from './services/auth.js';
import { allowedHostsProtection, crossOriginProtection, securityHeaders } from './express/security.js';
import type { ConnectionWrapper } from './connections.js';
import { createApi, mountApi } from './api/index.js';
import { mountDocs } from './api/docs.js';
import { mountUi } from './ui.js';
import type { AppLocals } from './types.js';

// resolves the files of the packages served to the browser
const require = createRequire(import.meta.url);

/** a string parameter of the query or the body, undefined for a missing or non-string value */
function stringParam(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

const viewsPath = path.join(packageDir, 'web/views');
const staticPath = path.join(packageDir, 'web/static');
/** directory of an npm package, with a trailing slash */
function modulesPath(module: string): string {
  const match = /.*\/node_modules\/[^/]+\//.exec(require.resolve(module).replace(/\\/g, '/'));
  if (!match) throw new Error(`no package directory found for ${module}`);
  return match[0];
}

export default function createApp(redisConnections: ConnectionWrapper): express.Express {
  const urlPrefix = config.get<string>('server.urlPrefix') || '';

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders(config.get<string>('server.frameAncestors')));
  app.use(allowedHostsProtection(config.get<string[]>('server.allowedHosts')));
  app.use(crossOriginProtection);
  app.use(partials());

  // express 'trust proxy' setting may be a boolean value or a string list with comma separated ip/network addresses
  // setting this value Express trusts x-forwarded-for/x-forwarded-host/x-forwarded-proto headers and sets variables accordingly
  // see https://expressjs.com/en/guide/behind-proxies.html
  const trustProxy = config.get<boolean | string>('server.trustProxy');
  if (trustProxy) {
    app.set('trust proxy', trustProxy);
  }

  if (!config.get<boolean>('noSave')) {
    app.saveConfig = myUtils.saveConnections;
  } else {
    app.saveConfig = () => Promise.resolve();
  }

  const locals: AppLocals = {
    layoutFilename: path.join(packageDir, 'web/views/layout.ejs'),
    redisConnections,
    rootPattern: config.get<string>('redis.rootPattern'),
    noLogData: config.get<boolean>('noLogData'),
    httpAuthDisabled:
      !config.get<string>('server.httpAuth.username') ||
      !(config.get<string>('server.httpAuth.passwordHash') || config.get<string>('server.httpAuth.password')),
    jwtSecret: config.get<string>('server.httpAuth.jwtSecret') || crypto.randomBytes(20).toString('base64'),
    signinPath: config.get<string>('server.signinPath'),
    httpAuthHeaderName: config.get<string>('server.httpAuthHeaderName'),
    // set here for html client side too, there only to modify displayed stuff
    // final read-only checks done at server side!
    redisReadOnly: config.get<boolean>('redis.readOnly'),
  };
  Object.assign(app.locals, locals);

  app.set('views', viewsPath);
  app.set('view engine', 'ejs');

  app.use(urlPrefix, express.static(staticPath));
  app.use(`${urlPrefix}/jstree`, express.static(path.join(modulesPath('jstree'), 'dist')));
  app.use(`${urlPrefix}/clipboard`, express.static(path.join(modulesPath('clipboard'), 'dist')));
  app.use(`${urlPrefix}/scripts/ejs.min.js`, express.static(path.join(modulesPath('ejs'), 'ejs.min.js')));
  // modulesPath() does not work on following plugin as this is not real npm module wih main script,
  // resolve its package.json instead (node_modules may be in a parent directory, e.g. npm workspaces)
  app.use(
    `${urlPrefix}/json-viewer`,
    express.static(path.join(path.dirname(require.resolve('jquery.json-viewer/package.json')), 'json-viewer')),
  );

  // the React client at {urlPrefix}/ui/, public like the old UI's page (the API checks the sign-in)
  mountUi(app, urlPrefix);

  app.get(`${urlPrefix}/`, getIndexPage);

  app.use(express.urlencoded({ extended: false, limit: config.get<string | number>('server.clientMaxBodySize') }));
  app.use(express.json({ limit: config.get<string | number>('server.clientMaxBodySize') }));

  app.use(`${urlPrefix}/sso`, async function (req, res) {
    if (!(req.method === 'GET' || req.method === 'POST')) {
      res.status(415).end();
      return;
    }
    await signinSso(req, res, urlPrefix);
  });

  // deprecated, replaced by POST /api/v3/auth/signin
  app.post(`${urlPrefix}/${locals.signinPath}`, deprecated(urlPrefix), signin);

  // API v3 (covenix) and its docs UI: the API routes declare their own security, not behind the session check of the
  // legacy routes; the OpenAPI document and the docs are public (they describe the open source API, no data)
  const { version } = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as { version: string };
  const auth = {
    disabled: locals.httpAuthDisabled,
    headerName: locals.httpAuthHeaderName,
    jwtSecret: locals.jwtSecret,
  };
  const api = createApi(version, urlPrefix, auth);
  mountApi(app, api, urlPrefix);
  mountDocs(app, api, urlPrefix);

  app.use(verifyAuthorizationToken);

  routes(app, urlPrefix);
  return app;
}

/** sign-in with the JSON Web Token of an identity provider (SSO), renders a page storing the session tokens */
async function signinSso(req: Request, res: Response, urlPrefix: string): Promise<void> {
  const { httpAuthDisabled, jwtSecret } = appLocals(req.app);
  let success = httpAuthDisabled;
  if (!success && ssoEnabled()) {
    const body = req.body as Record<string, unknown> | undefined;
    let ssoToken: unknown;
    if (req.query?.['access_token']) ssoToken = req.query['access_token'];
    if (body?.['access_token']) ssoToken = body['access_token'];
    success = await verifySsoToken(stringParam(ssoToken) ?? '');
  }
  if (!success) {
    res.redirect(`${urlPrefix}/`);
    return;
  }
  const { bearerToken, queryToken } = await signSessionTokens(jwtSecret);
  res.render('home/home-sso.ejs', {
    title: 'Home',
    layout: '',
    bearerToken: bearerToken,
    queryToken: queryToken,
    redirectUrl: './',
  });
}

/** sign-in with username and password, or renewal of a session token, answers with new session tokens */
async function signin(req: Request, res: Response): Promise<void> {
  const success = await checkSignin(req);
  if (!success) {
    res.json({ ok: false });
    return;
  }
  const { bearerToken, queryToken } = await signSessionTokens(appLocals(req.app).jwtSecret);
  res.json({ ok: true, bearerToken, queryToken });
}

async function checkSignin(req: Request): Promise<boolean> {
  const { httpAuthDisabled, httpAuthHeaderName, jwtSecret } = appLocals(req.app);
  if (httpAuthDisabled) {
    return true;
  }
  const body = req.body as Record<string, unknown> | undefined;
  if (body && (body['username'] || body['password'])) {
    // signin with username and password; String(): a numeric username or password of a form
    return checkCredentials(String(body['username']), String(body['password']), req.ip);
  }
  const authorization = (req.get(httpAuthHeaderName) || '').split(/\s+/);
  if (/^Bearer$/i.test(authorization[0] ?? '')) {
    return jwtVerify(jwtSecret, authorization[1] || '');
  }
  return false;
}

function getIndexPage(req: Request, res: Response): void {
  const locals = appLocals(req.app);
  locals.sentinelDefaultGroupName = myUtils.getRedisSentinelGroupName();
  res.render('home/home.ejs', {
    title: 'Home',
    layout: locals.layoutFilename,
  });
}

/** checks the session token of all requests that follow (query, body or authorization header) */
async function verifyAuthorizationToken(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { httpAuthDisabled, httpAuthHeaderName, jwtSecret } = appLocals(req.app);
  if (httpAuthDisabled) {
    next();
    return;
  }
  const body = req.body as Record<string, unknown> | undefined;
  let token: unknown;
  if (body?.['redisCommanderQueryToken']) {
    token = body['redisCommanderQueryToken'];
  } else if (req.query['redisCommanderQueryToken']) {
    token = req.query['redisCommanderQueryToken'];
  } else {
    const authorization = (req.get(httpAuthHeaderName) || '').split(/\s+/);
    if (/^Bearer$/i.test(authorization[0] ?? '')) {
      token = authorization[1] || '';
    }
  }

  if (!token) {
    res.status(401).end('Unauthorized - Missing Token');
    return;
  }
  // a token that is no string (e.g. given twice in the query) is invalid
  const success = typeof token === 'string' && (await jwtVerify(jwtSecret, token));
  if (!success) {
    res.status(401).end('Unauthorized - Token Invalid or Expired');
    return;
  }
  next();
}
