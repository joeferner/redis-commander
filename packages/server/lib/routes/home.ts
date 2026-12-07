import * as myUtils from '../util.js';
import config from 'config';
import * as connectionService from '../services/connections.js';
import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import type { ConnectionOptions } from 'tls';
import { appLocals, bodyOf } from '../express/middlewares.js';
import type { ConnectionConfig } from '../types.js';

/** a text field of the body: strings as they are, numbers as string (JSON bodies), undefined otherwise */
function optionalText(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' ? value : undefined;
}

/** a PEM certificate or key of a form field, "\n" written as text replaced with a line break; undefined if empty */
function pemText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value.replace(/\\n/g, '\n') : undefined;
}

/** the TLS options of the form fields "<prefix>CA", "<prefix>PublicKey", "<prefix>PrivateKey", "<prefix>ServerName" */
function customTLS(body: Record<string, unknown>, prefix: string): ConnectionOptions {
  const tls: ConnectionOptions = {};
  const ca = pemText(body[`${prefix}CA`]);
  if (ca) tls.ca = ca;
  const cert = pemText(body[`${prefix}PublicKey`]);
  if (cert) tls.cert = cert;
  const key = pemText(body[`${prefix}PrivateKey`]);
  if (key) tls.key = key;
  const servername = body[`${prefix}ServerName`];
  if (typeof servername === 'string' && servername) tls.servername = servername;
  return tls;
}

/** @param deprecation middleware marking the routes as deprecated (replaced by the API v3) */
export default function (deprecation: RequestHandler): Router {
  const router = express.Router();

  router.get('/connections', deprecation, getConnections);
  router.post('/login', deprecation, postLogin);
  router.post('/login/detectDb', deprecation, postLoginDetectDb);
  router.get('/config', deprecation, getConfig);
  router.post('/logout/:connectionId', deprecation, postLogout);

  function getConnections(req: Request, res: Response): void {
    res.json({
      ok: true,
      connections: appLocals(req.app).redisConnections.convertConnectionsInfoForUI(),
    });
  }

  function getConfig(req: Request, res: Response): void {
    // do not return connections at all, that queried via /connections route...
    res.send(config.get<object>('ui'));
  }

  /** convert a number or a string of digits to an integer, throws an error otherwise; missing values get the default */
  function toInteger(
    value: unknown,
    name: string,
    defaultValue: number,
    min: number,
    max = Number.MAX_SAFE_INTEGER,
  ): number {
    if (value === undefined || value === '') return defaultValue;
    const num =
      typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(num) || num < min || num > max) {
      throw new Error(`invalid ${name}`);
    }
    return num;
  }

  /** extract all connection data needed from body of request to create a new connection
   *  object suitable to create new redis client from via utility function.
   *  Function throws error if data are missing or non-parsable.
   *  This function understands redis connections via socket, single ip or sentinel.
   *
   *  @param body body of request with connection data
   *  @returns connection object
   */
  function extractLoginDataFromBody(body: Record<string, unknown>): ConnectionConfig {
    const newConnection: ConnectionConfig = {
      label: optionalText(body['label']),
      port: toInteger(body['port'], 'port', 6379, 1, 65535),
      username: optionalText(body['username']) || null,
      password: optionalText(body['password']),
      dbIndex: toInteger(body['dbIndex'], 'database index', 0, 0),
    };

    if (body['serverType'] === 'sentinel') {
      newConnection.sentinels = myUtils.parseRedisServerList('newConnection', body['sentinels']);
      newConnection.sentinelName = myUtils.getRedisSentinelGroupName(optionalText(body['sentinelName']));
      switch (body['sentinelPWType']) {
        case 'sentinel':
          newConnection.sentinelPassword = optionalText(body['sentinelPassword']);
          break;
        case 'redis':
          newConnection.sentinelPassword = optionalText(body['password']);
          break;
      }
      if (body['sentinelTLS'] === 'yes') {
        newConnection.sentinelTLS = true;
      } else if (body['sentinelTLS'] === 'custom') {
        newConnection.sentinelTLS = customTLS(body, 'sentinelTLS');
      }
    } else if (body['serverType'] === 'cluster') {
      newConnection.clusters = myUtils.parseRedisServerList('newConnection', body['clusters']);
      delete newConnection.port;
    } else if (typeof body['hostname'] === 'string') {
      if (body['hostname'].startsWith('/')) {
        newConnection.path = body['hostname'];
      } else {
        newConnection.host = body['hostname'];
      }
    } else {
      throw new Error('invalid or missing hostname or socket path');
    }

    if (body['redisTLS'] === 'yes') {
      newConnection.tls = true;
      newConnection.clusterNoTlsValidation = typeof body['clusterNoTlsValidation'] !== 'undefined'; // checkbox
    } else if (body['redisTLS'] === 'custom') {
      newConnection.tls = customTLS(body, 'redisTLS');
      newConnection.clusterNoTlsValidation = typeof body['clusterNoTlsValidation'] !== 'undefined';
    }
    return newConnection;
  }

  async function postLogin(req: Request, res: Response): Promise<void> {
    let newConnection: ConnectionConfig;
    try {
      newConnection = extractLoginDataFromBody(bodyOf(req));
    } catch (e) {
      res.json({
        ok: false,
        message: myUtils.errorMessage(e),
      });
      return;
    }

    let added;
    try {
      added = await connectionService.addConnection(appLocals(req.app).redisConnections, newConnection, (cfg) =>
        req.app.saveConfig(cfg),
      );
    } catch (e) {
      if (!(e instanceof connectionService.ConnectionFailedError)) throw e;
      res.json({ ok: false, message: 'invalid login: ' + e.message });
      return;
    }
    if (!added) {
      res.json({ ok: true, message: 'already logged in to this server and db' });
      return;
    }
    res.json({ ok: true });
  }

  async function postLoginDetectDb(req: Request, res: Response): Promise<void> {
    let newConnection: ConnectionConfig;
    try {
      newConnection = extractLoginDataFromBody(bodyOf(req));
    } catch (e) {
      res.json({
        ok: false,
        message: myUtils.errorMessage(e),
      });
      return;
    }

    let databases;
    try {
      databases = await connectionService.detectDatabases(newConnection);
    } catch (e) {
      res.json({ ok: false, message: myUtils.errorMessage(e) });
      return;
    }
    res.json({ ok: true, ...databases });
  }

  async function postLogout(req: Request, res: Response): Promise<void> {
    const param: unknown = req.params['connectionId'];
    const connectionId = typeof param === 'string' ? param : '';
    const removed = await connectionService.removeConnection(appLocals(req.app).redisConnections, connectionId, (cfg) =>
      req.app.saveConfig(cfg),
    );
    if (!removed) {
      res.status(404).end(`Could not remove connection ${connectionId}.`);
      return;
    }
    res.send('OK');
  }

  return router;
}
