// The ioredis methods called with a callback still return a promise, ioredis handles its rejection
// (passed to the callback). Turned off until the callbacks are replaced with async/await (Phase 3).
/* eslint-disable @typescript-eslint/no-floating-promises */
import async from 'async';
import inflection from 'inflection';
import * as myutil from '../util.js';
import config from 'config';
import express, { type Application, type NextFunction, type Request, type Response, type Router } from 'express';
import { Cluster, type Redis } from 'ioredis';
import { splitCommandLine } from '@redis-commander/shared';
import * as middlewares from '../express/middlewares.js';
import { redisOptionsOf } from '../connections.js';
import type { RedisConnection } from '../types.js';

const tombStone = 'REDISCOMMANDERTOMBSTONE';

import * as redisCoreCmds from '../redisCommands/redisCore.js';

// Simple RegEx to decide if String or Binary, test for first control characters
// ref for possible groups https://github.com/slevithan/xregexp/blob/master/tools/output/categories.js
// Exclude "normal" text control chars:  Tab (\x9), LineFeed (\xA), CarriageReturn (\xD),
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const ControlCharRegEx = new RegExp('[\0-\x08\x0B\x0C\x0E-\x1F\x7F]');

let rootPattern: string;

/** callback of the functions doing the work of a route: next() of Express */
type Next = (err?: unknown) => void;

/** a line of "info" or "cluster info" */
interface InfoEntry {
  key: string;
  value: string;
}

/** answer of /server/info for one connection */
interface ServerInfo {
  label: string | undefined;
  host: string | undefined;
  port: number | undefined;
  db: number | undefined;
  connectionId: string;
  info?: InfoEntry[];
  disabled?: boolean;
  error?: string;
}

/** a node of the key tree (jstree) */
interface KeyTreeNode {
  id: string;
  text: string;
  count: number;
  keyName: string;
  fullKey?: string;
  children?: boolean;
  rel?: string;
  state?: { opened: boolean };
}

type HashFields = Record<string, string | null>;
type HashFieldsCallback = (err?: Error | null, fieldsAndValues?: HashFields) => void;

export default function (app: Application): { apiv1: Router; apiv2: Router } {
  rootPattern = middlewares.appLocals(app).rootPattern;
  const routerV1 = express.Router();
  const routerV2 = express.Router();

  // ATTN: behaviour of (*) in route name will change in Express 5.x
  //   https://github.com/expressjs/express/issues/2495
  //
  // syntax /key/:key(*) is used to allow redis keys with "/" in it too
  // example: redis key a/b/c -> url /key/a/b/c -> param key='a/b/c'
  // route tester ui: https://wesleytodd.github.io/express-route-tester/
  routerV1.get('/server/info', getServerInfo);
  // moved index url param to query param to allow keys with '/'
  routerV1.get('/key/:connectionId/:key(*)', getKeyDetails);
  routerV1.post('/key/:connectionId/:key(*)', middlewares.checkReadOnlyMode, postKey);
  routerV1.post('/keys/:connectionId/:key(*)', middlewares.checkReadOnlyMode, postKeys);

  // modify entries - legacy api
  routerV1.post('/listvalue/', middlewares.checkReadOnlyMode, postAddListValueOld);
  routerV1.post('/setmember/', middlewares.checkReadOnlyMode, postAddSetMemberOld);
  routerV1.post('/editListValue', middlewares.checkReadOnlyMode, postEditListValueOld);
  routerV1.post('/editSetMember', middlewares.checkReadOnlyMode, postEditSetMemberOld);
  routerV1.post('/editZSetMember', middlewares.checkReadOnlyMode, postEditZSetMemberOld);
  routerV1.post('/editHashRow', middlewares.checkReadOnlyMode, postEditHashFieldOld);

  // helpers and get values
  routerV1.post('/encodeString/:stringValue', encodeString);
  routerV1.get('/keystree/:connectionId/:keyPrefix(*)', getKeysTree);
  routerV1.get('/keystree/:connectionId', getKeysTree);
  routerV1.get('/keys/:connectionId/:keyPrefix(*)', getKeys);
  routerV1.post('/exec/:connectionId', postExec);
  routerV1.get('/connection', isConnected);

  routerV1.param('connectionId', middlewares.findConnection);
  routerV1.use(checkConnectionClosedHandler);

  // ================
  // new version 2 api, routes to modify redis entries has changed
  // ================
  // common functions and key retrieval identical to v1 api
  routerV2.get('/server/info', getServerInfo);
  routerV2.get('/server/:connectionId/info', getServerInfo);
  routerV2.get('/server/:connectionId/cluster/nodes', getClusterNodes);
  routerV2.get('/key/:connectionId/:key(*)', getKeyDetails);
  routerV2.post('/key/:connectionId/:key(*)', middlewares.checkReadOnlyMode, postKey);
  routerV2.patch('/key/:connectionId/:key(*)', middlewares.checkReadOnlyMode, renameKey);
  routerV2.post('/keys/:connectionId/:key(*)', middlewares.checkReadOnlyMode, postKeys);
  // modify entries - newer api with post/put/del and additional POST equivalents
  // and unified form params

  routerV2.post('/list/value', middlewares.checkReadOnlyMode, postAddListValue);
  routerV2.put('/list/value', middlewares.checkReadOnlyMode, postEditListValue);
  routerV2.delete('/list/value', middlewares.checkReadOnlyMode, postDeleteListValue);
  routerV2.post('/list/value/add', middlewares.checkReadOnlyMode, postAddListValue);
  routerV2.post('/list/value/edit', middlewares.checkReadOnlyMode, postEditListValue);
  routerV2.post('/list/value/delete', middlewares.checkReadOnlyMode, postDeleteListValue);

  routerV2.post('/set/member', middlewares.checkReadOnlyMode, postAddSetMember);
  routerV2.put('/set/member', middlewares.checkReadOnlyMode, postEditSetMember);
  routerV2.delete('/set/member', middlewares.checkReadOnlyMode, postDeleteSetMember);
  routerV2.post('/set/member/add', middlewares.checkReadOnlyMode, postAddSetMember);
  routerV2.post('/set/member/edit', middlewares.checkReadOnlyMode, postEditSetMember);
  routerV2.post('/set/member/delete', middlewares.checkReadOnlyMode, postDeleteSetMember);

  routerV2.post('/zset/member', middlewares.checkReadOnlyMode, postAddZSetMember);
  routerV2.put('/zset/member', middlewares.checkReadOnlyMode, postEditZSetMember);
  routerV2.delete('/zset/member', middlewares.checkReadOnlyMode, postDeleteZSetMember);
  routerV2.post('/zset/member/add', middlewares.checkReadOnlyMode, postAddZSetMember);
  routerV2.post('/zset/member/edit', middlewares.checkReadOnlyMode, postEditZSetMember);
  routerV2.post('/zset/member/delete', middlewares.checkReadOnlyMode, postDeleteZSetMember);

  routerV2.post('/xset/member', middlewares.checkReadOnlyMode, postAddXSetMember);
  routerV2.put('/xset/member', middlewares.checkReadOnlyMode, notImplemented);
  routerV2.delete('/xset/member', middlewares.checkReadOnlyMode, postDeleteXSetMember);
  routerV2.post('/xset/member/add', middlewares.checkReadOnlyMode, postAddXSetMember);
  routerV2.post('/xset/member/edit', middlewares.checkReadOnlyMode, notImplemented);
  routerV2.post('/xset/member/delete', middlewares.checkReadOnlyMode, postDeleteXSetMember);

  routerV2.get('/hash/key/:connectionId/:key(*)', getHashField);
  routerV2.post('/hash/field', middlewares.checkReadOnlyMode, postAddHashField);
  routerV2.put('/hash/field', middlewares.checkReadOnlyMode, postEditHashField);
  routerV2.delete('/hash/field', middlewares.checkReadOnlyMode, postDeleteHashField);
  routerV2.post('/hash/field/add', middlewares.checkReadOnlyMode, postAddHashField);
  routerV2.post('/hash/field/edit', middlewares.checkReadOnlyMode, postEditHashField);
  routerV2.post('/hash/field/delete', middlewares.checkReadOnlyMode, postDeleteHashField);

  // helpers and stuff same as v1 api
  routerV2.post('/encodeString/:stringValue', encodeString);
  routerV2.get('/keystree/:connectionId/:keyPrefix(*)', getKeysTree);
  routerV2.get('/keystree/:connectionId', getKeysTree);
  routerV2.get('/keys/:connectionId/:keyPrefix(*)', getKeys);
  routerV2.post('/exec/:connectionId', postExec);
  routerV2.get('/connection', isConnected);

  // new to v2
  routerV2.get('/redisCommands', getRedisCommands);

  routerV2.param('connectionId', middlewares.findConnection);
  routerV2.use(checkConnectionClosedHandler);
  return {
    apiv1: routerV1,
    apiv2: routerV2,
  };
}

/** the connection of the route (parameter connectionId) */
function connectionOf(res: Response): RedisConnection {
  return middlewares.connectionLocals(res).connection;
}

/** a route parameter, the empty string if missing */
function param(req: Request, name: string): string {
  return req.params[name] ?? '';
}

function notImplemented(req: Request, res: Response): void {
  res.status(501).send('ERROR: function not implemented');
}

function isConnected(req: Request, res: Response): void {
  if (middlewares.appLocals(req.app).redisConnections.getList()[0]) {
    res.send(true);
    return;
  }
  res.send(false);
}

/** Express error handler called if some function calls next(errObj)
 *  This middleware comes before the default error handler and checks if error object was generated by
 *  RedisClient on redis connection as connection is closed (network errors and similar)
 *  Returns JSON to client if true, passes error object to next error handler if no connection error
 *
 *  @param err error object
 *  @param req Express request object
 *  @param res Express response object
 *  @param next Express next() function to call next middleware
 */
function checkConnectionClosedHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (err && !res.headersSent) {
    const { message, stack } = err as { message?: unknown; stack?: unknown };
    if (message === 'Connection is closed.' && typeof stack === 'string' && stack.indexOf('redis/event_handler.js')) {
      res.status(503).send({
        success: false,
        message: message,
        connectionClosed: true,
      });
      return;
    }
  }
  next(err);
}

function getServerInfo(req: Request, res: Response, next: NextFunction): void {
  const { connection, connectionId } = res.locals as Partial<middlewares.ConnectionLocals>;
  const redisConnections = middlewares.appLocals(req.app).redisConnections;
  // only one server requested
  if (connection) {
    void serverInfo(connection, function (err, serverInfo) {
      if (err) {
        console.error('Error checking info for a connection: ' + connectionId + ' - ' + JSON.stringify(err));
        // add if basic info is available, mark as unavailable
        serverInfo.disabled = true;
      }
      const retList = [];
      retList.push(serverInfo);
      res.json({ data: retList });
    });
  }
  // need info of all servers, may hang if one server is not available
  else if (redisConnections.getList().length > 0) {
    const allServerInfo: ServerInfo[] = [];
    // change from Array.forEach to async.each to not error out if one connection is not available atm!
    async.each(
      redisConnections.getList(),
      function (redisConnection, callback) {
        void serverInfo(redisConnection, function (err, serverInfo) {
          if (err) {
            console.error(
              'Error checking info for a connection: ' +
                redisConnection.options.connectionId +
                ' - ' +
                JSON.stringify(err),
            );
            // add if basic info is available, mark as unavailable
            serverInfo.disabled = true;
            allServerInfo.push(serverInfo);
            callback(null);
            return;
          }
          allServerInfo.push(serverInfo);
          callback(null);
        });
      },
      function () {
        // ignore errors, just send (possible) empty array
        res.json({ data: allServerInfo });
      },
    );
  } else {
    next('No redis connections');
  }
}

/** middleware to fetch the result of the redis command "cluster nodes" returned as an object
 *
 * @param req Express request object
 * @param res Express response object
 * @param next Express next middleware function
 */
function getClusterNodes(req: Request, res: Response, next: NextFunction): void {
  const { connection, connectionId } = res.locals as Partial<middlewares.ConnectionLocals>;
  if (connection) {
    // only one server requested
    clusterNodes(connection, function (err, nodeInfo) {
      if (err) {
        console.error(`Error checking cluster info for a connection: ${connectionId} - ${JSON.stringify(err)}`);
        res.json({ error: 'error reading cluster node info from server' });
      } else {
        res.json({ data: nodeInfo });
      }
    });
  } else {
    next('No redis connections');
  }
}

/** "key:value" lines of "info" and "cluster info", empty lines skipped if skipEmpty is set */
function parseInfoLine(line: string): InfoEntry {
  const parts = line.trim().split(':');
  return {
    key: inflection.humanize(parts[0] ?? ''),
    value: parts.slice(1).join(':'),
  };
}

async function serverInfo(
  redisConnection: RedisConnection,
  callback: (err: unknown, serverInfo: ServerInfo) => void,
): Promise<void> {
  const redisOpt = redisOptionsOf(redisConnection);
  // info() function does not return as long this is in connecting state
  if (redisConnection.status !== 'ready') {
    async.nextTick(function () {
      callback(null, {
        label: redisConnection.label,
        host: redisOpt.host,
        port: redisOpt.port,
        db: redisConnection.options.db,
        connectionId: redisConnection.options.connectionId,
        disabled: true,
        error: 'Status: ' + redisConnection.status,
      });
    });
    return;
  }

  const connectionInfo: ServerInfo = {
    label: redisConnection.label,
    host: redisOpt.host,
    port: redisOpt.port,
    db: redisConnection.options.db,
    connectionId: redisConnection.options.connectionId,
  };

  try {
    let isCluster = false;
    const info = await redisConnection.info();
    const infoEntries = info.split('\n').map(function (line) {
      const parts = line.trim().split(':');
      if (parts[0] === 'cluster_enabled' && parts[1] === '1') isCluster = true;
      return parseInfoLine(line);
    });
    connectionInfo.info = infoEntries;

    if (isCluster) {
      try {
        const clusterInfo = await redisConnection.cluster('INFO');
        const infos = clusterInfo
          .split('\n')
          .filter((line) => line.trim())
          .map((line) => parseInfoLine(line));
        const clusterInfoIdx = infoEntries.findIndex((ci) => ci.key === 'Cluster enabled');
        infoEntries.splice(clusterInfoIdx + 1, 0, ...infos);
      } catch (errCI) {
        // catch this here to return normal "info" output at least
        console.warn(`Error calling "cluster info" on cluster connection ${connectionInfo.connectionId}`, errCI);
      }
    }
    callback(null, connectionInfo);
  } catch (errInfo) {
    console.error('getServerInfo', errInfo);
    connectionInfo.error = myutil.errorMessage(errInfo);
    callback(errInfo, connectionInfo);
  }
}

/** a node of the output of "cluster nodes" */
interface ClusterNode {
  id: string | undefined;
  node: string | undefined;
  hostname: string;
  aux: string;
  flags: string | undefined;
  primaryMaster: string | undefined;
  pingSent: string | undefined;
  pongReceived: string | undefined;
  configEpoch: string | undefined;
  linkState: string | undefined;
  slots: string;
}

function clusterNodes(redisConnection: RedisConnection, callback: (err: unknown, nodes: ClusterNode[]) => void): void {
  redisConnection
    .cluster('NODES')
    .then((cn) => {
      const nodes = String(cn)
        .split('\n')
        .map((line): ClusterNode => {
          const fields = line.trim().split(' ');
          return {
            id: fields.shift(),
            node: fields.shift(),
            hostname: '',
            aux: '',
            flags: fields.shift(),
            primaryMaster: fields.shift(),
            pingSent: fields.shift(),
            pongReceived: fields.shift(),
            configEpoch: fields.shift(),
            linkState: fields.shift(),
            slots: fields.join(' '),
          };
        })
        .filter((n) => n.node !== undefined);
      callback(null, nodes);
    })
    .catch((errCN: unknown) => {
      console.error('clusterNodes', errCN);
      callback(errCN, []);
    });
}

// this needs special handling for read-only mode. Must check all commands and classify
// if command to view or manipulate data...
function postExec(req: Request, res: Response): void {
  const cmd = middlewares.bodyOf(req)['cmd'];
  const connection = connectionOf(res);
  if (typeof cmd !== 'string' || cmd.trim() === '') {
    res.status(400).json({ data: 'ERROR: Missing command, expected parameter "cmd"' });
    return;
  }
  const parts = splitCommandLine(cmd.trim());
  const commandName = (parts[0] ?? '').toLowerCase();

  // must be in our white list to be allowed in read only mode
  if (middlewares.appLocals(req.app).redisReadOnly) {
    if (!isReadOnlyCommand(commandName, connection)) {
      res.json({ data: 'ERROR: Command not read-only' });
      return;
    }
  }

  // block MULTI command as long as no support implemented. breaks too many things currently
  // same for MONITOR (#424)
  if (commandName === 'multi' || commandName === 'monitor') {
    res.json({ data: `ERROR: Command ${commandName} not supported via web cli` });
    return;
  }

  // check if command is valid is done by ioredis if called with
  // 'connection.call(command, ...)' and our callback called to handle it
  // but throws Error if called via 'connection[commandName].apply(connection, ...)'
  connection.call(commandName, parts.slice(1), function (err, results) {
    if (err) {
      res.json({ data: err.message });
      return;
    }
    res.json({ data: results });
  });
}

/** check if given command is a read-only command for the connection.
 *  If server supports listing all commands this list includes all commands the server
 *  understands (also plugin commands). If server does not support "command" commando
 *  this check is done again a hardcoded list of read-only commands, therefore may miss
 *  some legit commands for newer servers or servers with extra plugins enabled.
 *
 *  @param command command name in lower case to check
 *  @param connection active redis connection object with optional additional command list attached
 *  @return true if command does not modify state of server
 */
function isReadOnlyCommand(command: string, connection: RedisConnection): boolean {
  // check dynamic command list for this connection if available
  const commandList = connection.options.commandList;
  if (commandList && commandList.ro.length > 0) {
    return commandList.ro.some((cmd) => cmd === command);
  } else {
    // fallback hardcoded list
    const commandUpper = command.toUpperCase();
    const commandSpace = commandUpper + ' ';
    return redisCoreCmds.readCmds.some(function (roCmd) {
      return roCmd === commandUpper || roCmd.startsWith(commandSpace);
    });
  }
}

/** this method returns a list with a list of active redis commands that can be sent
 *  via POST /exec route. It is used to initialise client-side CmdParser.
 *  There is no client side check to filter commands send via exec throu this list.
 *
 *  @param req express request object
 *  @param res express response object
 */
function getRedisCommands(req: Request, res: Response): void {
  if (middlewares.appLocals(req.app).redisReadOnly) {
    res.json({ data: redisCoreCmds.readCmds });
  } else {
    res.json({ data: [...redisCoreCmds.readCmds, ...redisCoreCmds.writeCmds] });
  }
}

function getKeyDetails(req: Request, res: Response, next: NextFunction): void {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  console.log(`loading key "${key}" from "${middlewares.connectionLocals(res).connectionId}"`);
  redisConnection.type(key, function (err, type) {
    if (err) {
      console.error('getKeyDetails', err);
      next(err);
      return;
    }

    switch (type) {
      case 'string':
        return getKeyDetailsString(key, res, next);
      case 'list':
        return getKeyDetailsList(key, req, res, next);
      case 'zset':
        return getKeyDetailsZSet(key, req, res, next);
      case 'stream':
        return getKeyDetailsXSet(key, req, res, next);
      case 'hash':
        return getKeyDetailsHash(key, res, next);
      case 'set':
        return getKeyDetailsSet(key, res, next);
      case 'ReJSON-RL':
        return getKeyDetailsReJSON(key, res, next);
    }

    // fallback for unknown types
    const details = {
      key: key,
      type: type,
    };
    res.json(details);
  });
}

function sendWithTTL(details: object, key: string, redisConnection: RedisConnection, res: Response): void {
  redisConnection.ttl(key, function (err, ttl) {
    if (err) {
      // TTL is not fatal
      console.error(err);
    }
    res.json(Object.assign({ ttl }, details));
  });
}

function getKeyDetailsString(key: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  redisConnection.get(key, function (err, val) {
    if (err) {
      console.error('getKeyDetailsString', err);
      next(err);
      return;
    }

    const details = {
      key: key,
      type: 'string',
      value: val,
    };

    // check if binary data / contains control chars
    if (config.get<boolean>('ui.binaryAsHex') && typeof val === 'string' && ControlCharRegEx.test(val)) {
      details.type = 'binary';
      details.value = Buffer.from(val).toString('base64');
    }

    sendWithTTL(details, key, redisConnection, res);
  });
}

/** start index of the query parameter "index", 0 if missing or invalid */
function startIndex(req: Request): number {
  const startIdx = parseInt(middlewares.queryString(req, 'index') ?? '', 10);
  return isNaN(startIdx) || startIdx < 0 ? 0 : startIdx;
}

function getKeyDetailsList(key: string, req: Request, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  const startIdx = startIndex(req);
  const endIdx = startIdx + 19;
  redisConnection.lrange(key, startIdx, endIdx, function (err, values) {
    if (err) {
      console.error('getKeyDetailsList', err);
      next(err);
      return;
    }

    let i = startIdx;
    const items = (values ?? []).map(function (item) {
      return {
        number: i++,
        value: item,
      };
    });
    redisConnection.llen(key, function (errLen, length = 0) {
      if (errLen) {
        console.error('getKeyDetailsList', errLen);
        next(errLen);
        return;
      }
      const details = {
        key: key,
        type: 'list',
        items: items,
        beginning: startIdx <= 0,
        end: endIdx >= length - 1,
        length: length,
      };
      sendWithTTL(details, key, redisConnection, res);
    });
  });
}

function getKeyDetailsHash(key: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  const fieldRetrievalStrategy =
    config.get<number>('ui.maxHashFieldSize') > 0 ? getSizeLimitedHashFields : getAllHashFields;

  fieldRetrievalStrategy(redisConnection, key, function (err, fieldsAndValues) {
    if (err) {
      console.error('getKeyDetailsHash', err);
      next(err);
      return;
    }

    const details = {
      key: key,
      type: 'hash',
      data: fieldsAndValues,
    };
    sendWithTTL(details, key, redisConnection, res);
  });
}

function getAllHashFields(redisConnection: RedisConnection, key: string, cb: HashFieldsCallback): void {
  redisConnection.hgetall(key, cb);
}

function getSizeLimitedHashFields(redisConnection: RedisConnection, key: string, cb: HashFieldsCallback): void {
  redisConnection.hkeys(key, function (err, fields) {
    if (err) {
      console.error('getKeyDetailsHash:keys', err);
      cb(err);
      return;
    }

    /**
     * @param fieldNames list of all field names
     * @param idx index of field name to work on
     * @param fieldsAndValues the map of fields to values
     * @param done final callback
     */
    function iterate(fieldNames: string[], idx: number, fieldsAndValues: HashFields, done: HashFieldsCallback): void {
      const fieldName = fieldNames[idx];
      if (fieldName === undefined) {
        done(null, fieldsAndValues);
      } else {
        getKeyDetailsHashField(key, fieldName, redisConnection, function (errDetails, result) {
          if (errDetails || !result) {
            done(errDetails);
            return;
          }
          // if the strlen > 0 and the result value is undefined then we want to return an explicit
          // null value, so it can be interpreted as a deferred lookup value
          fieldsAndValues[fieldName] = result[0] < config.get<number>('ui.maxHashFieldSize') ? result[1] : null;
          iterate(fieldNames, idx + 1, fieldsAndValues, done);
        });
      }
    }

    iterate(fields ?? [], 0, {}, cb);
  });
}

// redis script to check the size of a hash field before retrieving it.
const checkAndHGetScript = `
local function checkAndGet(k, f)
  local vlen=redis.call('hstrlen', k, f)
  if (vlen > 0 and vlen < tonumber(ARGV[1])) then
    return {vlen, redis.call('hget', k, f)}
  else
    return {vlen, nil}
  end
end
return {(checkAndGet(KEYS[1], KEYS[2]))}
`;

function getKeyDetailsHashField(
  key: string,
  field: string,
  redisConnection: RedisConnection,
  next: (err?: Error | null, result?: [number, string | null]) => void,
): void {
  redisConnection.eval(
    checkAndHGetScript,
    2,
    key,
    field,
    config.get<number>('ui.maxHashFieldSize'),
    function (err, data) {
      if (err) {
        console.error('getKeyDetailsHashField', err);
        next(err);
        return;
      }
      // the script returns [[valueLength, value?]]
      next(null, (data as [number, string | null][])[0]);
    },
  );
}

function getKeyDetailsReJSON(key: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);

  redisConnection.call('JSON.GET', key, function (err, result) {
    if (err) {
      console.error('getKeyDetailsReJSON', err);
      next(err);
      return;
    }

    const details = {
      key: key,
      type: 'ReJSON-RL',
      value: result,
    };

    sendWithTTL(details, key, redisConnection, res);
  });
}

function getKeyDetailsSet(key: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  redisConnection.smembers(key, function (err, members) {
    if (err) {
      console.error('getKeyDetailsSet', err);
      next(err);
      return;
    }

    const details = {
      key: key,
      type: 'set',
      members: members,
    };
    sendWithTTL(details, key, redisConnection, res);
  });
}

function getKeyDetailsZSet(key: string, req: Request, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  const startIdx = startIndex(req);
  const endIdx = startIdx + 19;
  redisConnection.zrevrange(key, startIdx, endIdx, 'WITHSCORES', function (err, values) {
    if (err) {
      console.error('getKeyDetailsZSet - zrevrange', err);
      next(err);
      return;
    }

    const items = mapZSetItems(values ?? []);

    let i = startIdx;
    items.forEach(function (item) {
      item.number = i++;
    });
    redisConnection.zcount(key, '-inf', '+inf', function (errCount, count) {
      let length = count ?? 0;
      if (errCount) {
        console.error('getKeyDetailsZSet - zcount', errCount);
        length = 0;
        //return next(err);
      }
      const details = {
        key: key,
        type: 'zset',
        items: items,
        beginning: startIdx <= 0,
        end: endIdx >= length - 1,
        length: length,
      };
      sendWithTTL(details, key, redisConnection, res);
    });
  });
}

function getKeyDetailsXSet(key: string, req: Request, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  const index = middlewares.queryString(req, 'index');
  let startIdx = index;

  if (typeof startIdx === 'undefined') {
    startIdx = '-';
  } else {
    // parse 1232343434324[-123] XSet type indexes
    const millis = parseInt(startIdx, 10);
    let subMillis = 0;
    if (startIdx.includes('-')) {
      subMillis = parseInt(startIdx.split('-')[1] ?? '', 10);
    }
    if (isNaN(millis) || millis < 0 || isNaN(subMillis) || subMillis < 0) {
      console.log('WARNING: Stream ID parsing faile. Fetching entries from top/bottom edge.');
      startIdx = '-';
    }
  }

  // get 19 values, just like in zset implementation
  const itemCount = 19 + 1;
  redisConnection.call('XRANGE', [key, startIdx, '+', 'COUNT', itemCount], function (err, result) {
    if (err) {
      console.error('getKeyDetailsXSet - xrange', err);
      next(err);
      return;
    }
    const items = mapXSetItems(result as [string, string[]][]);

    let i = 1;
    items.forEach(function (item) {
      item.number = i++;
    });

    redisConnection.xlen(key, function (errLen, count) {
      let length = count ?? 0;
      if (errLen) {
        console.error('getKeyDetailsXSet - xlen', errLen);
        length = 0;
        //return next(err);
      }
      const details = {
        key: key,
        type: 'stream',
        items: items,
        beginning: startIdx,
        end: itemCount, // endIdx >= length - 1, TODO: last item's timestamp?
        length: length,
      };
      sendWithTTL(details, key, redisConnection, res);
    });
  });
}

/** check the request body has all fields needed, answers with 400 if one is missing.
 *  Must be called before any redis command: some edits remove the old value first and
 *  crashed the server process on missing new values.
 *  Numbers (JSON bodies) are converted to strings.
 *
 *  @param req Express request object
 *  @param res Express response object
 *  @param fields names of the required fields
 *  @return the fields as strings, undefined if one is missing
 */
function bodyFields<F extends string>(req: Request, res: Response, fields: F[]): Record<F, string> | undefined {
  const body = middlewares.bodyOf(req);
  const missing = fields.filter((f) => typeof body[f] !== 'string' && typeof body[f] !== 'number');
  if (missing.length > 0) {
    res.status(400).json({ success: false, message: `Missing ${missing.map((f) => `"${f}"`).join(', ')}` });
    return undefined;
  }
  return Object.fromEntries(fields.map((f) => [f, String(body[f] as string | number)])) as Record<F, string>;
}

/** calls work with the connection given by the body field connectionField (routes without the parameter connectionId) */
function withBodyConnection(
  req: Request,
  res: Response,
  next: NextFunction,
  connectionField: string,
  work: () => void,
): void {
  const connectionId: unknown = middlewares.bodyOf(req)[connectionField];
  middlewares.findConnection(req, res, work, String(connectionId));
}

// legacy
function postAddListValueOld(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'stringValue', 'type']);
  if (!body) return;
  withBodyConnection(req, res, next, 'listConnectionId', function () {
    addListValue(body.key, body.stringValue, body.type, res, next);
  });
}

function postEditListValueOld(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['listKey', 'listIndex', 'listValue']);
  if (!body) return;
  withBodyConnection(req, res, next, 'listConnectionId', function () {
    editListValue(body.listKey, body.listIndex, body.listValue, res, next);
  });
}

function postAddSetMemberOld(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['setKey', 'setMemberName']);
  if (!body) return;
  withBodyConnection(req, res, next, 'setConnectionId', function () {
    addSetMember(body.setKey, body.setMemberName, res, next);
  });
}

function postEditSetMemberOld(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['setKey', 'setMember', 'setOldMember']);
  if (!body) return;
  withBodyConnection(req, res, next, 'setConnectionId', function () {
    editSetMember(body.setKey, body.setMember, body.setOldMember, res, next);
  });
}

function postEditZSetMemberOld(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['zSetKey', 'zSetScore', 'zSetValue', 'zSetOldValue']);
  if (!body) return;
  withBodyConnection(req, res, next, 'zSetConnectionId', function () {
    editZSetMember(body.zSetKey, body.zSetScore, body.zSetValue, body.zSetOldValue, res, next);
  });
}

function postEditHashFieldOld(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['hashKey', 'hashField', 'hashFieldValue']);
  if (!body) return;
  withBodyConnection(req, res, next, 'hashConnectionId', function () {
    editHashField(body.hashKey, body.hashField, body.hashFieldValue, res, next);
  });
}

// legacy api end
// ===================

// ===================
// new v2
// ===================
// list
function postAddListValue(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'value', 'type']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    addListValue(body.key, body.value, body.type, res, next);
  });
}

function postEditListValue(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'index', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editListValue(body.key, body.index, body.value, res, next);
  });
}

function postDeleteListValue(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'index']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editListValue(body.key, body.index, tombStone, res, next);
  });
}

// sorted set
function postAddZSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'score', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    addZSetMember(body.key, body.score, body.value, res, next);
  });
}

function postEditZSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'score', 'value', 'oldValue']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editZSetMember(body.key, body.score, body.value, body.oldValue, res, next);
  });
}

function postDeleteZSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editZSetMember(body.key, 0, tombStone, body.value, res, next);
  });
}

// stream
function postAddXSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'timestamp', 'field', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    addXSetMember(body.key, body.timestamp, body.field, body.value, res, next);
  });
}

// not allowed in redis currently
// function postEditXSetMember (req, res, next)

function postDeleteXSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'timestamp']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    deleteXSetMember(body.key, body.timestamp, res, next);
  });
}

// hash
function getHashField(req: Request, res: Response, next: NextFunction): void {
  const key = param(req, 'key');
  const field = middlewares.queryString(req, 'field');
  if (!field) {
    console.error('Missing "field" query parameter');
    res.status(400).send({ success: false, message: 'Missing "field" query parameter' });
    return;
  }

  const redisConnection = connectionOf(res);
  console.log(
    `loading hash field "${field}" for key "${key}" from "${middlewares.connectionLocals(res).connectionId}"`,
  );

  redisConnection.hget(key, field, function (err, data) {
    if (err) {
      console.error('getHashField', err);
      next(err);
      return;
    }

    res.json({
      key: key,
      field: field,
      data: data,
    });
  });
}

function postAddHashField(req: Request, res: Response, next: NextFunction): void {
  postEditHashField(req, res, next);
}

function postEditHashField(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'field', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editHashField(body.key, body.field, body.value, res, next);
  });
}

function postDeleteHashField(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'field']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editHashField(body.key, body.field, tombStone, res, next);
  });
}

// set
function postAddSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    addSetMember(body.key, body.value, res, next);
  });
}

function postEditSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'value', 'oldValue']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editSetMember(body.key, body.value, body.oldValue, res, next);
  });
}

function postDeleteSetMember(req: Request, res: Response, next: NextFunction): void {
  const body = bodyFields(req, res, ['key', 'value']);
  if (!body) return;
  withBodyConnection(req, res, next, 'connectionId', function () {
    editSetMember(body.key, tombStone, body.value, res, next);
  });
}

// end new api v2
// ========

function addSetMember(key: string, member: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(member, function (decodedString) {
    redisConnection.sadd(key, decodedString, function (err) {
      if (err) {
        console.error('addSetMember', err);
        next(err);
        return;
      }
      res.send('ok');
    });
  });
}

function addListValue(key: string, value: string, type: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  const callback = function (err?: Error | null): void {
    if (err) {
      console.error('addListValue', err);
      next(err);
      return;
    }
    res.send('ok');
  };
  myutil.decodeHTMLEntities(value, function (decodedString) {
    switch (type) {
      case 'lpush':
        redisConnection.lpush(key, decodedString, callback);
        return;
      case 'rpush':
        redisConnection.rpush(key, decodedString, callback);
        return;
      default: {
        const err = new Error('invalid type');
        console.error('addListValue', err);
        next(err);
      }
    }
  });
}

function editListValue(key: string, index: string, value: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(value, function (decodedString) {
    // for deletion - first set this specific index to TOMBSTONE and then delete all TOMBSTONES
    // otherwise all list entries with this old value will be deleted...
    redisConnection.lset(key, index, decodedString, function (err) {
      if (err) {
        console.error('editListValue', err);
        next(err);
        return;
      }
      if (decodedString === tombStone) {
        redisConnection.lrem(key, 0, decodedString, function (errRem) {
          if (errRem) {
            console.error('removeListValue', errRem);
            next(errRem);
            return;
          }
          res.send('ok');
        });
      } else {
        res.send('ok');
      }
    });
  });
}

function editSetMember(key: string, member: string, oldMember: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(oldMember, function (decodedOld) {
    if (member === tombStone) {
      redisConnection.srem(key, decodedOld, function (err) {
        if (err) {
          console.error('editSetMember - srem', err);
          next(err);
          return;
        }
        res.send('ok');
      });
      return;
    }
    // add the new member first and remove the old one only afterwards, so the old member is
    // kept if the new one cannot be added
    myutil.decodeHTMLEntities(member, function (decodedMember) {
      redisConnection.sadd(key, decodedMember, function (errAdd) {
        if (errAdd) {
          console.error('editSetMember - sadd', errAdd);
          next(errAdd);
          return;
        }
        if (decodedMember === decodedOld) {
          res.send('ok');
          return;
        }
        redisConnection.srem(key, decodedOld, function (err) {
          if (err) {
            console.error('editSetMember - srem', err);
            next(err);
            return;
          }
          res.send('ok');
        });
      });
    });
  });
}

function addZSetMember(key: string, score: number | string, value: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(value, function (decodedString) {
    redisConnection.zadd(key, score, decodedString, function (err) {
      if (err) {
        console.error('addZSetMember', err);
        next(err);
        return;
      }
      res.send('ok');
    });
  });
}

function editZSetMember(
  key: string,
  score: number | string,
  value: string,
  oldValue: string,
  res: Response,
  next: Next,
): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(oldValue, function (decodedOld) {
    if (value === tombStone) {
      redisConnection.zrem(key, decodedOld, function (err) {
        if (err) {
          console.error('editZSetMember', err);
          next(err);
          return;
        }
        res.send('ok');
      });
      return;
    }
    // add the new member first and remove the old one only afterwards, so the old member is
    // kept if the new one cannot be added (e.g. invalid score)
    myutil.decodeHTMLEntities(value, function (decodedValue) {
      redisConnection.zadd(key, score, decodedValue, function (err) {
        if (err) {
          console.error('editZSetMember', err);
          next(err);
          return;
        }
        if (decodedValue === decodedOld) {
          res.send('ok');
          return;
        }
        redisConnection.zrem(key, decodedOld, function (errRem) {
          if (errRem) {
            console.error('editZSetMember', errRem);
            next(errRem);
            return;
          }
          res.send('ok');
        });
      });
    });
  });
}

/**
 *  Stream related functions (XSet) - only add and delete allowed, no edit
 */

function addXSetMember(key: string, timestamp: string, field: string, value: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(field, function (decodedField) {
    myutil.decodeHTMLEntities(value, function (decodedValue) {
      redisConnection.xadd(key, timestamp, decodedField, decodedValue, function (err) {
        if (err) {
          console.error('addXSetMember', err);
          next(err);
          return;
        }
        res.send('ok');
      });
    });
  });
}

function deleteXSetMember(key: string, timestamp: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  /* WARNING:
   * InRedis 5.0.4, deleting the latest key screws up XREAD clients!
   * See this thread:
   * https://stackoverflow.com/questions/55497990/redis-streams-inconsistent-behavior-of-blocking-xread-after-xdel
   *
   * Posible solution: use a LUA script to check if we're deleting the latest and call XSETID in an atomic delete call?
   */
  redisConnection.xdel(key, timestamp, function (err) {
    if (err) {
      console.error('deleteXSetMember', err);
      next(err);
      return;
    }
    console.log(`deleted from xset ${key} timestamp ${timestamp}`);
    res.send('ok');
  });
}

function editHashField(key: string, field: string, value: string, res: Response, next: Next): void {
  const redisConnection = connectionOf(res);
  myutil.decodeHTMLEntities(field, function (decodedField) {
    myutil.decodeHTMLEntities(value, function (decodedValue) {
      if (value === tombStone) {
        redisConnection.hdel(key, decodedField, function (err) {
          if (err) {
            console.error('editHashField - hdel error: ', err);
            next(err);
            return;
          }
          console.debug(`key ${key} attribute ${decodedField} deleted`);
          res.send('ok');
        });
      } else {
        redisConnection.hset(key, decodedField, decodedValue, function (err, count) {
          if (err) {
            console.error('editHashField - hset error: ', err);
            next(err);
            return;
          }
          console.debug(`key ${key} attribute ${decodedField} ${count === 0 ? 'modified' : 'added'}`);
          res.send('ok');
        });
      }
    });
  });
}

function postKey(req: Request, res: Response, next: NextFunction): void {
  const action = req.query['action'];
  if (action === 'delete') {
    deleteKey(req, res, next);
  } else if (action === 'patch' || middlewares.bodyOf(req)['action'] === 'patch') {
    renameKey(req, res, next);
  } else if (action === 'decode') {
    decodeKey(req, res, next);
  } else {
    saveKey(req, res, next);
  }
}

function saveKey(req: Request, res: Response, next: NextFunction): void {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  const body = middlewares.bodyOf(req);
  const stringValue = body['stringValue'];
  if (typeof stringValue !== 'string') {
    res.status(400).send('Missing "stringValue"');
    return;
  }

  console.log(`saving key "${key}"`);
  redisConnection.type(key, function (err, keyType) {
    if (err) {
      console.error('saveKey', err);
      next(err);
      return;
    }
    myutil.decodeHTMLEntities(stringValue, function (value) {
      const score = parseInt(String(body['keyScore']), 10);
      const formType = body['keyType'];
      const type = typeof formType === 'undefined' ? keyType : formType;
      // fields needed by some types, a missing one threw a TypeError in decodeHTMLEntities() before
      const required = type === 'hash' ? ['fieldName'] : type === 'stream' ? ['keyTimestamp', 'fieldValue'] : [];
      const missing = required.filter((f) => typeof body[f] !== 'string' && typeof body[f] !== 'number');
      if (missing.length > 0) {
        res.status(400).json({ success: false, message: `Missing ${missing.map((f) => `"${f}"`).join(', ')}` });
        return;
      }
      const field = String(body['fieldName']);
      const timestamp = String(body['keyTimestamp']);
      const fieldValue = String(body['fieldValue']);
      switch (type) {
        case 'string':
        case 'none':
          return posKeyDetailsString(key, value, req, res, next);
        case 'list':
          return addListValue(key, value, 'lpush', res, next);
        case 'set':
          return addSetMember(key, value, res, next);
        case 'zset':
          return addZSetMember(key, score, value, res, next);
        case 'stream':
          return addXSetMember(key, timestamp, fieldValue, value, res, next);
        case 'hash':
          return editHashField(key, field, value, res, next);
        case 'ReJSON-RL':
          return editReJSONData(key, value, req, res, next);
        default:
          return next(new Error('Unhandled type ' + (typeof type === 'string' ? type : JSON.stringify(type))));
      }
    });
  });
}

function decodeKey(req: Request, res: Response, next: NextFunction): void {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);

  redisConnection.get(key, function (err, val) {
    if (err) {
      console.error('decodeKey', err);
      next(err);
      return;
    }
    if (val === null || val === undefined) {
      res.status(404).send(`Key "${key}" not found`);
      return;
    }
    const decoded = Buffer.from(val, 'base64').toString('ascii');
    res.send(decoded);
  });
}

function encodeString(req: Request, res: Response): void {
  const val = param(req, 'stringValue');
  const encoded = Buffer.from(val).toString('base64');
  res.send(encoded);
}

function deleteKey(req: Request, res: Response, next: NextFunction): void {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  console.log(`deleting key "${key}"`);
  redisConnection.del(key, function (err) {
    if (err) {
      console.error('deleteKey', err);
      next(err);
      return;
    }

    res.send('ok');
  });
}

function renameKey(req: Request, res: Response, next: NextFunction): void {
  const keyOld = param(req, 'key');
  const body = middlewares.bodyOf(req);
  const keyNew = String(body['key']);
  const force = body['force'];
  const redisConnection = connectionOf(res);

  console.log(`rename key "${keyOld}" to "${keyNew}" (force=${String(force)})`);
  if (keyOld.localeCompare(keyNew) === 0) {
    res.json('ok');
    return;
  }

  if (force === true || force === 'true') {
    redisConnection.rename(keyOld, keyNew, function (err) {
      if (err) {
        console.error('renameKey::rename', err);
        next(err);
        return;
      }
      res.json('ok');
    });
  } else {
    redisConnection.renamenx(keyOld, keyNew, function (err, exists) {
      if (err) {
        console.error('renameKey::renamenx', err);
        next(err);
        return;
      }
      if (exists === 0) {
        res.json({ error: { code: 'ERR_KEY_EXISTS', title: `Key with name "${keyNew}" already exists` } });
      } else {
        res.json('ok');
      }
    });
  }
}

function posKeyDetailsString(key: string, value: string, req: Request, res: Response, next: Next): void {
  if (!middlewares.appLocals(req.app).noLogData) console.log('new value for key: ', value);
  const redisConnection = connectionOf(res);
  redisConnection.set(key, value, function (err) {
    if (err) {
      console.error('posKeyDetailsString', err);
      next(err);
      return;
    }
    res.send('OK');
  });
}

function editReJSONData(key: string, value: string, req: Request, res: Response, next: Next): void {
  if (!middlewares.appLocals(req.app).noLogData) console.log('new value for key: ', value);
  const redisConnection = connectionOf(res);
  redisConnection.call('JSON.SET', key, '.', value, function (err) {
    if (err) {
      console.error('editReJSONData', err);
      next(err);
      return;
    }
    res.send('OK');
  });
}

function getKeys(req: Request, res: Response, next: NextFunction): void {
  const prefix = param(req, 'keyPrefix');
  const limit = Number(req.params['limit']) || 100;
  const redisConnection = connectionOf(res);
  console.log(`loading keys by prefix "${prefix}"`);
  redisConnection.keys(prefix, function (err, found = []) {
    if (err) {
      console.error('getKeys', err);
      next(err);
      return;
    }
    console.log(`found ${found.length} keys for "${prefix}"`);

    let keys = found;
    if (keys.length > 1) {
      keys = myutil.distinct(
        keys.map(function (key) {
          const idx = key.indexOf(redisConnection.options.foldingChar, prefix.length);
          if (idx > 0) {
            return key.substring(0, idx + 1);
          }
          return key;
        }),
      );
    }

    if (keys.length > limit) {
      keys = keys.slice(0, limit);
    }

    res.json({ data: keys.sort() });
  });
}

function getKeysTree(req: Request, res: Response, next: NextFunction): void {
  getKeysTreeAsync(req, res, next).catch(next);
}

async function getKeysTreeAsync(req: Request, res: Response, next: NextFunction): Promise<void> {
  // the route /keystree/:connectionId has no keyPrefix
  const prefix: string | undefined = req.params['keyPrefix'];
  const { connection: redisConnection, connectionId } = middlewares.connectionLocals(res);
  const foldingChar = redisConnection.options.foldingChar;
  console.log(`loading keys by prefix "${prefix}"`);
  let search;
  if (prefix) {
    search = prefix.replace(/[*[\]?\\]/g, '\\$&') + '*';
  } else {
    search = rootPattern;
  }

  // for cluster setup need to query all nodes, not only one as for all other...
  const nodes: Redis[] = redisConnection instanceof Cluster ? redisConnection.nodes('master') : [redisConnection];
  const promises = await Promise.allSettled(nodes.map((node) => node.keys(search)));
  // especially for cluster special handling needed
  // might have 3 nodes, must iterate result of every node as there might be some follow-up
  // calls to the server (TTL, number of hash keys and similar) for "leaf-keys" within this virtual tree level
  // afterward these lists can be unified to one -> there might be keys from different nodes from different server
  // for the same level:
  // e.g. node 1: /blah: one sub-key group "blub/" and one string "yammy"
  //      node 2: /blah: two sub-key groups "blub/" "blubber/" and one string "yo"
  // must be merged into "/blah" with:
  //      - two sub-key group "blub/" "blubber/"
  //      - two strings "yammy" "yo"
  const nodeResults: KeyTreeNode[] = [];
  for (let idxPromise = 0; idxPromise < promises.length; ++idxPromise) {
    const result = promises[idxPromise];
    const node = nodes[idxPromise];
    if (!result || !node) continue;
    const nodeName = `${node.options.host}:${node.options.port}`;
    if (result.status === 'rejected') {
      console.error(`getKeys failed for "${prefix}" on node ${idxPromise} (${nodeName})`, result.reason);
      next(result.reason);
      return;
    }
    console.log(`found ${result.value.length} keys for "${prefix}" on node ${idxPromise} (${nodeName})`);

    const lookup: Record<string, KeyTreeNode> = {};
    const reducedKeys: KeyTreeNode[] = [];

    try {
      result.value.forEach(function (fullKey) {
        let key = fullKey;
        if (prefix) {
          key = key.substring(prefix.length);
        }
        const parts = key.split(foldingChar);
        let firstPart = '';

        // attn: key may begin with folding char - then add string after folding char too
        // otherwise will get endless loop with ui
        // distinguish between entire key starting with folding char and subkey having multiple
        // folding chars next to each other (e.g. :main vs main::sub)
        if (key.startsWith(foldingChar) && !prefix) {
          parts.shift(); // remove empty first entry due to key starting with folding char
          firstPart = foldingChar;
        }
        firstPart += parts[0];
        if (parts.length > 1) {
          firstPart += foldingChar;
        }

        const known = lookup[firstPart];
        if (known && Object.hasOwn(lookup, firstPart)) {
          known.count++;
        } else {
          // must provide unique id over all connections for jstree to work correctly
          const keyData: KeyTreeNode = {
            id: connectionId + ':' + (prefix ? prefix : '') + firstPart,
            text: firstPart,
            count: parts.length === 1 ? 0 : 1,
            keyName: firstPart,
            fullKey: fullKey,
          };
          if (parts.length !== 1) {
            keyData.children = true;
          }
          lookup[firstPart] = keyData;
          reducedKeys.push(keyData);
        }
      });
    } catch (e) {
      console.log(`Cannot group keys for treeview, used MULTI command before? - ` + myutil.errorMessage(e));
      res
        .status(400)
        .send({ success: false, message: 'Error getting sub keys for this tree' + myutil.errorMessage(e) });
      return;
    }

    for (const keyData of reducedKeys) {
      // add additional information for non-folders / full keys
      if (!keyData.children && keyData.fullKey !== undefined) {
        const fullKey = keyData.fullKey;
        let type;
        try {
          type = await node.type(fullKey);
          keyData.rel = type;
        } catch (errType) {
          // log error and assign string for now but do not stop further key scanning
          console.warn(`Got error retrieving key type for ${fullKey} from ${nodeName}: ${String(errType)}`);
          type = 'string';
        }
        // string may be binary too, cannot validate without reading value?
        try {
          let count;
          if (type === 'list') {
            count = await node.llen(fullKey);
          } else if (type === 'set') {
            count = await node.scard(fullKey);
          } else if (type === 'zset') {
            count = await node.zcard(fullKey);
          } else if (type === 'stream') {
            count = await node.xlen(fullKey);
          }
          if (count) {
            keyData.text += ' (' + count + ')';
          }
        } catch (errSize) {
          // just ignore size, nothing added than...
          console.warn(`Got error retrieving key size for ${type} ${fullKey} from ${nodeName}: ${String(errSize)}`);
        }
      }
      delete keyData.fullKey;

      // all data from first node are directly copied, all additional nodes must check if
      // this "folder" is already known and needs to be merged into result
      if (idxPromise > 0 && keyData.count !== 0) {
        const folder = nodeResults.find((item) => item.id === keyData.id);
        if (folder) {
          folder.count += keyData.count;
        } else {
          nodeResults.push(keyData);
        }
      } else {
        nodeResults.push(keyData);
      }
    }
  }

  nodeResults
    .sort(function (a, b) {
      return a.text > b.text ? 1 : -1;
    })
    .forEach(function (keyData) {
      // add count text if it is a "folder" (key prefix with multiple sub keys)
      if (keyData.count !== 0) {
        keyData.text += '* (' + keyData.count + ')';
        keyData.state = {
          opened: false,
        };
      }
    });

  res.json({ data: nodeResults });
}

function postKeys(req: Request, res: Response, next: NextFunction): void {
  const action: unknown = req.query['action'];
  if (action === 'delete') {
    deleteKeys(param(req, 'key'), res, next);
  } else {
    next(new Error("Invalid action '" + String(action) + "'"));
  }
}

function deleteKeys(keyQuery: string, res: Response, next: NextFunction): void {
  const redisConnection = connectionOf(res);
  console.log(`deleting keys by prefix "${keyQuery}"`);
  redisConnection.keys(keyQuery, function (err, keys = []) {
    if (err) {
      console.error('deleteKeys', err);
      next(err);
      return;
    }

    async.eachLimit(
      keys,
      10,
      function (key, callback) {
        redisConnection.del(key, callback);
      },
      function (errDel) {
        if (errDel) {
          console.error('deleteKeys', errDel);
          next(errDel);
          return;
        }
        res.send('ok');
      },
    );
  });
}

/** an entry of a sorted set, with its number in the list shown */
interface ZSetItem {
  score: string | undefined;
  value: string | undefined;
  number?: number;
}

function mapZSetItems(items: string[]): ZSetItem[] {
  const results: ZSetItem[] = [];
  for (let i = 0; i < items.length; i += 2) {
    results.push({
      score: items[i + 1],
      value: items[i],
    });
  }
  return results;
}

/** an entry of a stream (only its first field and value), with its number in the list shown */
interface XSetItem {
  timestamp: string;
  field: string | undefined;
  value: string | undefined;
  number?: number;
}

// 1554806507854-0,ccm:group:join,{"groups":[groupX]} ....aaand:[["1554806507854-0",["ccm:group:join","{\"groups\":[groupX]}"]]]

function mapXSetItems(items: [string, string[]][]): XSetItem[] {
  return items.map(([timestamp, fields]) => ({
    timestamp,
    field: fields[0],
    value: fields[1],
  }));
}
