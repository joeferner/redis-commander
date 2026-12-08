import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as myUtils from './util.js';
import crypto from 'crypto';
import config from 'config';
import routes from './routes/index.js';
import { deprecated } from './express/deprecation.js';
import { packageDir } from './packageDir.js';
import { appLocals } from './express/middlewares.js';
import { jwtVerify, signSessionTokens } from './express/sessionTokens.js';
import { checkCredentials } from './services/auth.js';
import { allowedHostsProtection, crossOriginProtection, securityHeaders } from './express/security.js';
import type { ConnectionWrapper } from './connections.js';
import { createApi, mountApi } from './api/index.js';
import { mountDocs } from './api/docs.js';
import { mountUi } from './ui.js';
import type { AppLocals } from './types.js';

/** a string parameter of the query or the body, undefined for a missing or non-string value */
function stringParam(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export default function createApp(redisConnections: ConnectionWrapper): express.Express {
  const urlPrefix = config.get<string>('server.urlPrefix') || '';

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders(config.get<string>('server.frameAncestors')));
  app.use(allowedHostsProtection(config.get<string[]>('server.allowedHosts')));
  app.use(crossOriginProtection);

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
    redisConnections,
    rootPattern: config.get<string>('redis.rootPattern'),
    noLogData: config.get<boolean>('noLogData'),
    httpAuthDisabled:
      !config.get<string>('server.httpAuth.username') ||
      !(config.get<string>('server.httpAuth.passwordHash') || config.get<string>('server.httpAuth.password')),
    jwtSecret: config.get<string>('server.httpAuth.jwtSecret') || crypto.randomBytes(20).toString('base64'),
    signinPath: config.get<string>('server.signinPath'),
    httpAuthHeaderName: config.get<string>('server.httpAuthHeaderName'),
    // the API checks it on each write
    redisReadOnly: config.get<boolean>('redis.readOnly'),
  };
  Object.assign(app.locals, locals);

  // checked by the healthcheck command (lib/healthcheck.ts) and container orchestrators
  app.get(`${urlPrefix}/healthcheck`, (_req, res) => {
    res.type('text').send('ok\n');
  });

  // the web client at {urlPrefix}/, public (the API checks the sign-in)
  mountUi(app, urlPrefix);

  app.use(express.urlencoded({ extended: false, limit: config.get<string | number>('server.clientMaxBodySize') }));
  app.use(express.json({ limit: config.get<string | number>('server.clientMaxBodySize') }));

  app.use(`${urlPrefix}/sso`, function (req, res) {
    if (!(req.method === 'GET' || req.method === 'POST')) {
      res.status(415).end();
      return;
    }
    signinSso(req, res, urlPrefix);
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

/**
 * the landing of the sign-in with an identity provider (SSO): its JSON Web Token (query or body "access_token") goes
 * to the web client in the fragment of the url, which is not sent to servers and not logged; the client signs in
 * with it (POST /api/v3/auth/sso) and removes it from the url
 */
function signinSso(req: Request, res: Response, urlPrefix: string): void {
  const body = req.body as Record<string, unknown> | undefined;
  const ssoToken = stringParam(body?.['access_token']) ?? stringParam(req.query['access_token']);
  const fragment = ssoToken ? `#sso_token=${encodeURIComponent(ssoToken)}` : '';
  res.redirect(303, `${urlPrefix}/${fragment}`);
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
