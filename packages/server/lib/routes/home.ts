import * as myUtils from '../util.js';
import config from 'config';
import * as connectionWrapper from '../connections.js';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { ConnectionOptions } from 'tls';
import { appLocals, bodyOf } from '../express/middlewares.js';
import type { ConfigWithConnections, ConnectionConfig, RedisConnection } from '../types.js';

/** the config object, the connections in it can be changed (ALLOW_CONFIG_MUTATIONS, see lib/cli.js) */
const configWithConnections = config as ConfigWithConnections;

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

export default function (): Router {
  const router = express.Router();

  router.get('/connections', getConnections);
  router.post('/login', postLogin);
  router.post('/login/detectDb', postLoginDetectDb);
  router.get('/config', getConfig);
  router.post('/logout/:connectionId', postLogout);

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

  function postLogin(req: Request, res: Response, next: NextFunction): void {
    const redisConnections = appLocals(req.app).redisConnections;
    // first check if this connection is already known & active - do not create duplicate connections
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

    if (redisConnections.containsConnection(newConnection)) {
      res.json({
        ok: true,
        message: 'already logged in to this server and db',
      });
      return;
    }

    // now try to log in
    if (newConnection.sentinels) {
      console.log('connecting sentinel... ', newConnection.sentinelName, JSON.stringify(newConnection.sentinels));
    } else if (newConnection.clusters) {
      console.log('connecting cluster... ', JSON.stringify(newConnection.clusters));
    } else {
      console.log('connecting... ', newConnection.host, newConnection.port);
    }
    const client = myUtils.createRedisClient(newConnection);
    let answered = false;
    redisConnections.setUpConnection(
      client,
      // called on connection errors (ECONNRESET, AUTH failed etc.), used to inform frontend about it
      function (err) {
        // errors after the login was answered: ioredis reconnects by itself
        if (answered) return;
        answered = true;
        console.log('Invalid Login: ' + String(err));
        // stop reconnecting, this client is not added to the list of connections
        client.disconnect();
        res.json({
          ok: false,
          message: 'invalid login: ' + (err.message ? err.message : JSON.stringify(err)),
        });
      },
      // called if connection was successful, add connection to our lists and configs and send back success to client
      function () {
        if (answered) return;
        answered = true;
        // add to in-memory connection list
        redisConnections.push(client);
        // written config and current in-memory config may differ
        if (!connectionWrapper.containsConnection(config.get<ConnectionConfig[]>('connections'), newConnection)) {
          configWithConnections.connections.push(newConnection);
        }
        req.app.saveConfig(configWithConnections, function (errSave) {
          if (errSave) {
            next(errSave);
            return;
          }
          res.json({ ok: true });
        });
      },
    );
  }

  /** the host shown for a connection: socket path, first sentinel or cluster node, or the host */
  function hostOf(client: RedisConnection): string | undefined {
    const redisOpt = connectionWrapper.redisOptionsOf(client);
    switch (client.options.type) {
      case 'socket':
        return redisOpt.path;
      case 'sentinel':
        return redisOpt.sentinels?.[0]?.host;
      case 'cluster':
        return client.options.clusters?.[0]?.host;
      default: // standalone
        return redisOpt.host;
    }
  }

  function disconnectClient(client: RedisConnection): void {
    // the client is disconnected right away, the QUIT may not be sent
    client.quit().catch(() => undefined);
    client.disconnect();
  }

  function postLoginDetectDb(req: Request, res: Response, next: NextFunction): void {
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
    // set db to zero as this one must exist, all higher numbers are optional...
    newConnection.dbIndex = 0;

    // now try to log in and get server info to check number of keys per db
    if (newConnection.sentinels) {
      console.log(
        'checking for dbs at sentinel... ',
        newConnection.sentinelName,
        JSON.stringify(newConnection.sentinels),
      );
    } else if (newConnection.clusters) {
      console.log('checking for dbs at cluster... ', JSON.stringify(newConnection.clusters));
    } else {
      console.log('checking for dbs... ', newConnection.host, newConnection.port);
    }

    const client = myUtils.createRedisClient(newConnection);
    client.on('error', function (err: Error) {
      disconnectClient(client);
      console.log('Cannot connect to redis db: ' + err.message);
      if (res.headersSent) return;
      res.json({
        ok: false,
        message: `Error connecting to Redis to get all databases used: ${err.message}`,
      });
    });
    client.on('ready', function () {
      Promise.allSettled([client.call('info', 'keyspace'), client.call('config', 'get', 'databases')])
        .then((promises) => {
          let dbMax = 16;
          // check which key-spaces aka dbs are holding keys right now
          if (promises[0].status === 'rejected') {
            const reason = promises[0].reason as Error | undefined;
            console.log(
              'Error calling "info" command to get all databases used.',
              reason ? reason.message : 'unknown error',
            );
            res.json({
              ok: false,
              message: reason ? reason.message : 'Error calling "info" command to get all databases used.',
            });
            return;
          }
          const dbLines = String(promises[0].value)
            .split('\n')
            .filter(function (line) {
              return line.trim().match(/^db\d+:/);
            })
            .map(function (line) {
              const parts = line.trim().split(':');
              return {
                dbIndex: (parts[0] ?? '').substring(2),
                keys: parts[1],
              };
            });
          // check number of max dbs allowed (config get databases), defaults to 16
          if (promises[1].status === 'rejected') {
            // ignore errors, often command not allowed for security n stuff
            console.info(
              'Cannot query max number of databases allowed, use default 16 instead: ',
              (promises[1].reason as Error | undefined)?.message,
            );
          } else {
            const value = promises[1].value;
            dbMax = Array.isArray(value) ? parseInt(String(value[1])) : 16;
          }

          res.json({
            ok: true,
            server: `${client.options.type} ${hostOf(client)}`,
            dbs: {
              used: dbLines,
              max: dbMax,
            },
          });
        })
        .finally(() => {
          disconnectClient(client);
        })
        .catch(next);
    });
  }

  function postLogout(req: Request, res: Response, next: NextFunction): void {
    const connectionId = req.params['connectionId'] ?? '';
    req.app.logout(connectionId, function (err) {
      if (err) {
        res.status(404).end(err.message);
        return;
      }
      const connections = config.get<ConnectionConfig[]>('connections');
      const index = connections.findIndex((connection) => connection.connectionId === connectionId);
      if (index < 0) {
        console.log(
          'postLogout - removeConnectionFromDefaults',
          'Could not remove ' + connectionId + ' from default connections.',
        );
        res.send('OK');
        return;
      }
      connections.splice(index, 1);
      configWithConnections.connections = connections;
      req.app.saveConfig(configWithConnections, function (errSave) {
        if (errSave) {
          next(errSave);
          return;
        }
        if (!res.headersSent) {
          res.send('OK');
        }
      });
    });
  }

  return router;
}
