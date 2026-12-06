import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as myUtils from './util.js';
import bodyParser from 'body-parser';
import partials from 'express-partials';
import jwt, { type Algorithm, type JwtPayload, type VerifyOptions } from 'jsonwebtoken';
import * as ssoKeys from './ssoKeys.js';
import crypto from 'crypto';
import { createRequire } from 'module';
import config from 'config';
import routes from './routes/index.js';
import { packageDir } from './packageDir.js';
import { appLocals } from './express/middlewares.js';
import type { ConnectionWrapper } from './connections.js';
import type { AppLocals } from './types.js';

/** the part of bcrypt and bcryptjs used here */
interface Bcrypt {
  compareSync(data: string, encrypted: string): boolean;
}

// resolves the files of the packages served to the browser, loads the optional native bcrypt
const require = createRequire(import.meta.url);
let bcrypt: Bcrypt;
try {
  bcrypt = require('bcrypt') as Bcrypt;
} catch {
  bcrypt = require('bcryptjs') as Bcrypt;
}

function comparePasswords(a: string, b: string): boolean {
  // make sure booth buffers have same length and make time comparison attacks to
  // guess pw length harder by calculation fixed length hmacs first
  const key = crypto.randomBytes(32);
  const bufA = crypto.createHmac('sha256', key).update(a).digest();
  const bufB = crypto.createHmac('sha256', key).update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

/** a string parameter of the query or the body, undefined for a missing or non-string value */
function stringParam(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

const usedTokens = new Set<string>();
// algorithm used for internal jwt session cookie signing
const jwtSessionSignAlgorithm = 'HS256';

/** forget a single use token 10 seconds after it expired, it cannot be used again before */
function forgetUsedTokenAfterExpiry(token: string, decodedToken: JwtPayload): void {
  if (decodedToken.exp) {
    setTimeout(
      () => {
        usedTokens.delete(token);
      },
      (decodedToken.exp + 10) * 1e3 - Date.now(),
    );
  }
}

function jwtSign(jwtSecret: string, data: object): Promise<string> {
  return new Promise((resolve, reject) =>
    jwt.sign(
      data,
      jwtSecret,
      {
        issuer: 'Redis Commander',
        subject: 'Session Token',
        expiresIn: 60,
        algorithm: jwtSessionSignAlgorithm,
        // unique id, otherwise tokens signed in the same second are equal and a single use token
        // is already used if another one was used before
        jwtid: crypto.randomUUID(),
      },
      (err, token) => (err || token === undefined ? reject(err ?? new Error('no token signed')) : resolve(token)),
    ),
  );
}

function jwtVerify(jwtSecret: string, token: string): Promise<boolean> {
  return new Promise((resolve) => {
    jwt.verify(
      token,
      jwtSecret,
      {
        issuer: 'Redis Commander',
        subject: 'Session Token',
        algorithms: [jwtSessionSignAlgorithm],
      },
      (err, decodedToken) => {
        if (err || typeof decodedToken !== 'object') {
          return resolve(false);
        }
        if (decodedToken['singleUse']) {
          if (usedTokens.has(token)) {
            console.log('Single-Usage token already used');
            return resolve(false);
          }
          usedTokens.add(token);
          forgetUsedTokenAfterExpiry(token, decodedToken);
        }
        return resolve(true);
      },
    );
  });
}

function jwtVerifySso(token: string): Promise<boolean> {
  return new Promise((resolve) => {
    // without "complete" jwt.verify() passes the payload only
    const verifyOpts: VerifyOptions & { complete?: false } = {
      issuer: config.get<string>('sso.allowedIssuer'),
      algorithms: config.get<Algorithm[]>('sso.jwtAlgorithms'),
    };
    if (config.get<string>('sso.audience')) {
      verifyOpts.audience = config.get<string>('sso.audience');
    }
    if (config.get<string>('sso.subject')) {
      verifyOpts.subject = config.get<string>('sso.subject');
    }
    // key to validate the signature with is either a shared secret, a configured public key
    // or one downloaded from the JWKS endpoint of the identity provider
    jwt.verify(token, ssoKeys.ssoKeyResolver, verifyOpts, (err, decodedToken) => {
      if (err || typeof decodedToken !== 'object') {
        console.log('SSO JWT token invalid: ' + (err ? err.message : 'no payload'));
        return resolve(false);
      }
      if (usedTokens.has(token)) {
        console.log('Single-Usage SSO token already used');
        return resolve(false);
      }
      const subject = decodedToken.sub;
      const email = stringParam(decodedToken['email']) || '<email not set>';
      const name = stringParam(decodedToken['name']) || '<name not set>';
      console.log(`remote sso login for user "${subject}" (${email}, ${name})`);

      // sso token should have expiry  to be able to free use token list...
      usedTokens.add(token);
      forgetUsedTokenAfterExpiry(token, decodedToken);

      return resolve(true);
    });
  });
}

const viewsPath = path.join(packageDir, 'web/views');
const staticPath = path.join(packageDir, 'web/static');
/** directory of an npm package, with a trailing slash */
function modulesPath(module: string): string {
  const match = /.*\/node_modules\/[^/]+\//.exec(require.resolve(module).replace(/\\/g, '/'));
  if (!match) throw new Error(`no package directory found for ${module}`);
  return match[0];
}

/** a new session token and a single use token, e.g. for the query of export/import downloads */
async function signSessionTokens(jwtSecret: string): Promise<{ bearerToken: string; queryToken: string }> {
  const [bearerToken, queryToken] = await Promise.all([
    jwtSign(jwtSecret, {}),
    jwtSign(jwtSecret, { singleUse: true }),
  ]);
  return { bearerToken, queryToken };
}

export default function createApp(redisConnections: ConnectionWrapper): express.Express {
  const urlPrefix = config.get<string>('server.urlPrefix') || '';

  const app = express();
  app.disable('x-powered-by');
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
    app.saveConfig = function (cfg, callback) {
      callback(null);
    };
  }
  app.logout = (connectionId, callback) => logout(redisConnections, connectionId, callback);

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
  app.use(`${urlPrefix}/dateformat`, express.static(path.join(modulesPath('dateformat'), 'lib')));
  app.use(`${urlPrefix}/scripts/ejs.min.js`, express.static(path.join(modulesPath('ejs'), 'ejs.min.js')));
  // modulesPath() does not work on following plugin as this is not real npm module wih main script,
  // resolve its package.json instead (node_modules may be in a parent directory, e.g. npm workspaces)
  app.use(
    `${urlPrefix}/json-viewer`,
    express.static(path.join(path.dirname(require.resolve('jquery.json-viewer/package.json')), 'json-viewer')),
  );

  app.get(`${urlPrefix}/`, getIndexPage);

  app.use(bodyParser.urlencoded({ extended: false, limit: config.get<string | number>('server.clientMaxBodySize') }));
  app.use(bodyParser.json({ limit: config.get<string | number>('server.clientMaxBodySize') }));

  app.use(`${urlPrefix}/sso`, function (req, res, next) {
    if (!(req.method === 'GET' || req.method === 'POST')) {
      res.status(415).end();
      return;
    }
    signinSso(req, res, urlPrefix).catch(next);
  });

  app.post(`${urlPrefix}/${locals.signinPath}`, function (req, res, next) {
    signin(req, res).catch(next);
  });
  app.use(function (req, res, next) {
    verifyAuthorizationToken(req, res, next).catch(next);
  });

  routes(app, urlPrefix);
  return app;
}

/** sign-in with the JSON Web Token of an identity provider (SSO), renders a page storing the session tokens */
async function signinSso(req: Request, res: Response, urlPrefix: string): Promise<void> {
  const { httpAuthDisabled, jwtSecret } = appLocals(req.app);
  let success = httpAuthDisabled;
  if (!success && config.get<boolean>('sso.enabled')) {
    const body = req.body as Record<string, unknown> | undefined;
    let ssoToken: unknown;
    if (req.query?.['access_token']) ssoToken = req.query['access_token'];
    if (body?.['access_token']) ssoToken = body['access_token'];
    success = await jwtVerifySso(stringParam(ssoToken) ?? '');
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
    // signin with username and password
    // explicit casts as fix for possible numeric username or password
    // no fast exit on wrong username to let evil guy not guess existing ones
    const username = String(body['username']);
    const password = String(body['password']);
    const validUser = comparePasswords(username, String(config.get<string | number>('server.httpAuth.username')));
    let validPass: boolean;
    if (config.get<string>('server.httpAuth.passwordHash')) {
      validPass = bcrypt.compareSync(password, config.get<string>('server.httpAuth.passwordHash'));
    } else {
      // prevent empty passwords
      validPass = comparePasswords(password, String(config.get<string | number>('server.httpAuth.password')));
    }
    // do log outcome on first login, all following requests use jwt
    if (validUser && validPass) {
      console.log('Login success for user ' + username + ' from remote ip ' + req.ip);
    } else {
      console.log('Login failed from remote ip ' + req.ip);
    }
    return validUser && validPass;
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

function logout(
  redisConnections: ConnectionWrapper,
  connectionId: string,
  callback: (err: Error | null) => void,
): void {
  const list = redisConnections.getList();
  const index = list.findIndex((instance) => instance.options.connectionId === connectionId);
  if (index < 0) {
    callback(new Error(`Could not remove connection ${connectionId}.`));
    return;
  }
  const [connectionToClose] = list.splice(index, 1);
  connectionToClose?.quit().catch((err: unknown) => {
    console.error(`closing connection ${connectionId} failed`, err);
  });
  callback(null);
}
