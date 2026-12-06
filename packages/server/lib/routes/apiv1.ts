import inflection from 'inflection';
import * as myutil from '../util.js';
import config from 'config';
import express, { type Application, type NextFunction, type Request, type Response, type Router } from 'express';
import { Cluster, type Redis } from 'ioredis';
import { splitCommandLine } from '@redis-commander/shared';
import * as middlewares from '../express/middlewares.js';
import { asyncHandler } from '../express/middlewares.js';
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
  routerV1.get('/server/info', asyncHandler(getServerInfo));
  // moved index url param to query param to allow keys with '/'
  routerV1.get('/key/:connectionId/:key(*)', asyncHandler(getKeyDetails));
  routerV1.post('/key/:connectionId/:key(*)', middlewares.checkReadOnlyMode, asyncHandler(postKey));
  routerV1.post('/keys/:connectionId/:key(*)', middlewares.checkReadOnlyMode, asyncHandler(postKeys));

  // modify entries - legacy api
  routerV1.post('/listvalue/', middlewares.checkReadOnlyMode, asyncHandler(postAddListValueOld));
  routerV1.post('/setmember/', middlewares.checkReadOnlyMode, asyncHandler(postAddSetMemberOld));
  routerV1.post('/editListValue', middlewares.checkReadOnlyMode, asyncHandler(postEditListValueOld));
  routerV1.post('/editSetMember', middlewares.checkReadOnlyMode, asyncHandler(postEditSetMemberOld));
  routerV1.post('/editZSetMember', middlewares.checkReadOnlyMode, asyncHandler(postEditZSetMemberOld));
  routerV1.post('/editHashRow', middlewares.checkReadOnlyMode, asyncHandler(postEditHashFieldOld));

  // helpers and get values
  routerV1.post('/encodeString/:stringValue', encodeString);
  routerV1.get('/keystree/:connectionId/:keyPrefix(*)', asyncHandler(getKeysTree));
  routerV1.get('/keystree/:connectionId', asyncHandler(getKeysTree));
  routerV1.get('/keys/:connectionId/:keyPrefix(*)', asyncHandler(getKeys));
  routerV1.post('/exec/:connectionId', asyncHandler(postExec));
  routerV1.get('/connection', isConnected);

  routerV1.param('connectionId', middlewares.findConnection);
  routerV1.use(checkConnectionClosedHandler);

  // ================
  // new version 2 api, routes to modify redis entries has changed
  // ================
  // common functions and key retrieval identical to v1 api
  routerV2.get('/server/info', asyncHandler(getServerInfo));
  routerV2.get('/server/:connectionId/info', asyncHandler(getServerInfo));
  routerV2.get('/server/:connectionId/cluster/nodes', asyncHandler(getClusterNodes));
  routerV2.get('/key/:connectionId/:key(*)', asyncHandler(getKeyDetails));
  routerV2.post('/key/:connectionId/:key(*)', middlewares.checkReadOnlyMode, asyncHandler(postKey));
  routerV2.patch('/key/:connectionId/:key(*)', middlewares.checkReadOnlyMode, asyncHandler(renameKey));
  routerV2.post('/keys/:connectionId/:key(*)', middlewares.checkReadOnlyMode, asyncHandler(postKeys));
  // modify entries - newer api with post/put/del and additional POST equivalents
  // and unified form params

  routerV2.post('/list/value', middlewares.checkReadOnlyMode, asyncHandler(postAddListValue));
  routerV2.put('/list/value', middlewares.checkReadOnlyMode, asyncHandler(postEditListValue));
  routerV2.delete('/list/value', middlewares.checkReadOnlyMode, asyncHandler(postDeleteListValue));
  routerV2.post('/list/value/add', middlewares.checkReadOnlyMode, asyncHandler(postAddListValue));
  routerV2.post('/list/value/edit', middlewares.checkReadOnlyMode, asyncHandler(postEditListValue));
  routerV2.post('/list/value/delete', middlewares.checkReadOnlyMode, asyncHandler(postDeleteListValue));

  routerV2.post('/set/member', middlewares.checkReadOnlyMode, asyncHandler(postAddSetMember));
  routerV2.put('/set/member', middlewares.checkReadOnlyMode, asyncHandler(postEditSetMember));
  routerV2.delete('/set/member', middlewares.checkReadOnlyMode, asyncHandler(postDeleteSetMember));
  routerV2.post('/set/member/add', middlewares.checkReadOnlyMode, asyncHandler(postAddSetMember));
  routerV2.post('/set/member/edit', middlewares.checkReadOnlyMode, asyncHandler(postEditSetMember));
  routerV2.post('/set/member/delete', middlewares.checkReadOnlyMode, asyncHandler(postDeleteSetMember));

  routerV2.post('/zset/member', middlewares.checkReadOnlyMode, asyncHandler(postAddZSetMember));
  routerV2.put('/zset/member', middlewares.checkReadOnlyMode, asyncHandler(postEditZSetMember));
  routerV2.delete('/zset/member', middlewares.checkReadOnlyMode, asyncHandler(postDeleteZSetMember));
  routerV2.post('/zset/member/add', middlewares.checkReadOnlyMode, asyncHandler(postAddZSetMember));
  routerV2.post('/zset/member/edit', middlewares.checkReadOnlyMode, asyncHandler(postEditZSetMember));
  routerV2.post('/zset/member/delete', middlewares.checkReadOnlyMode, asyncHandler(postDeleteZSetMember));

  routerV2.post('/xset/member', middlewares.checkReadOnlyMode, asyncHandler(postAddXSetMember));
  routerV2.put('/xset/member', middlewares.checkReadOnlyMode, notImplemented);
  routerV2.delete('/xset/member', middlewares.checkReadOnlyMode, asyncHandler(postDeleteXSetMember));
  routerV2.post('/xset/member/add', middlewares.checkReadOnlyMode, asyncHandler(postAddXSetMember));
  routerV2.post('/xset/member/edit', middlewares.checkReadOnlyMode, notImplemented);
  routerV2.post('/xset/member/delete', middlewares.checkReadOnlyMode, asyncHandler(postDeleteXSetMember));

  routerV2.get('/hash/key/:connectionId/:key(*)', asyncHandler(getHashField));
  routerV2.post('/hash/field', middlewares.checkReadOnlyMode, asyncHandler(postAddHashField));
  routerV2.put('/hash/field', middlewares.checkReadOnlyMode, asyncHandler(postEditHashField));
  routerV2.delete('/hash/field', middlewares.checkReadOnlyMode, asyncHandler(postDeleteHashField));
  routerV2.post('/hash/field/add', middlewares.checkReadOnlyMode, asyncHandler(postAddHashField));
  routerV2.post('/hash/field/edit', middlewares.checkReadOnlyMode, asyncHandler(postEditHashField));
  routerV2.post('/hash/field/delete', middlewares.checkReadOnlyMode, asyncHandler(postDeleteHashField));

  // helpers and stuff same as v1 api
  routerV2.post('/encodeString/:stringValue', encodeString);
  routerV2.get('/keystree/:connectionId/:keyPrefix(*)', asyncHandler(getKeysTree));
  routerV2.get('/keystree/:connectionId', asyncHandler(getKeysTree));
  routerV2.get('/keys/:connectionId/:keyPrefix(*)', asyncHandler(getKeys));
  routerV2.post('/exec/:connectionId', asyncHandler(postExec));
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

/** awaits a redis command, a failure is logged with the given name before it is passed on */
async function logged<T>(name: string, command: Promise<T>): Promise<T> {
  try {
    return await command;
  } catch (err) {
    console.error(name, err);
    throw err;
  }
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

async function getServerInfo(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { connection } = res.locals as Partial<middlewares.ConnectionLocals>;
  const redisConnections = middlewares.appLocals(req.app).redisConnections;
  if (connection) {
    // only one server requested
    res.json({ data: [await serverInfo(connection)] });
  } else if (redisConnections.getList().length > 0) {
    // info of all servers, a server not available is marked as disabled
    res.json({ data: await Promise.all(redisConnections.getList().map(serverInfo)) });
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
async function getClusterNodes(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { connection, connectionId } = res.locals as Partial<middlewares.ConnectionLocals>;
  if (!connection) {
    next('No redis connections');
    return;
  }
  // only one server requested
  let nodeInfo;
  try {
    nodeInfo = await clusterNodes(connection);
  } catch (err) {
    console.error(`Error checking cluster info for a connection: ${connectionId} - ${JSON.stringify(err)}`);
    res.json({ error: 'error reading cluster node info from server' });
    return;
  }
  res.json({ data: nodeInfo });
}

/** "key:value" lines of "info" and "cluster info", empty lines skipped if skipEmpty is set */
function parseInfoLine(line: string): InfoEntry {
  const parts = line.trim().split(':');
  return {
    key: inflection.humanize(parts[0] ?? ''),
    value: parts.slice(1).join(':'),
  };
}

/** the output of "info" (and "cluster info" for clusters) of the connection, never throws: if the
 *  server cannot be queried the info is marked as disabled */
async function serverInfo(redisConnection: RedisConnection): Promise<ServerInfo> {
  const redisOpt = redisOptionsOf(redisConnection);
  const connectionInfo: ServerInfo = {
    label: redisConnection.label,
    host: redisOpt.host,
    port: redisOpt.port,
    db: redisConnection.options.db,
    connectionId: redisConnection.options.connectionId,
  };

  // info() function does not return as long this is in connecting state
  if (redisConnection.status !== 'ready') {
    return { ...connectionInfo, disabled: true, error: 'Status: ' + redisConnection.status };
  }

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
  } catch (errInfo) {
    console.error('getServerInfo', errInfo);
    console.error(
      'Error checking info for a connection: ' + connectionInfo.connectionId + ' - ' + JSON.stringify(errInfo),
    );
    connectionInfo.error = myutil.errorMessage(errInfo);
    // add if basic info is available, mark as unavailable
    connectionInfo.disabled = true;
  }
  return connectionInfo;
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

async function clusterNodes(redisConnection: RedisConnection): Promise<ClusterNode[]> {
  const cn = await logged('clusterNodes', redisConnection.cluster('NODES'));
  return String(cn)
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
}

// this needs special handling for read-only mode. Must check all commands and classify
// if command to view or manipulate data...
async function postExec(req: Request, res: Response): Promise<void> {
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
  // 'connection.call(command, ...)', an unknown command rejects the promise
  // but throws Error if called via 'connection[commandName].apply(connection, ...)'
  let results;
  try {
    results = await connection.call(commandName, parts.slice(1));
  } catch (err) {
    res.json({ data: myutil.errorMessage(err) });
    return;
  }
  res.json({ data: results });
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

async function getKeyDetails(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  console.log(`loading key "${key}" from "${middlewares.connectionLocals(res).connectionId}"`);
  const type = await logged('getKeyDetails', redisConnection.type(key));

  switch (type) {
    case 'string':
      return getKeyDetailsString(key, res);
    case 'list':
      return getKeyDetailsList(key, req, res);
    case 'zset':
      return getKeyDetailsZSet(key, req, res);
    case 'stream':
      return getKeyDetailsXSet(key, req, res);
    case 'hash':
      return getKeyDetailsHash(key, res);
    case 'set':
      return getKeyDetailsSet(key, res);
    case 'ReJSON-RL':
      return getKeyDetailsReJSON(key, res);
  }

  // fallback for unknown types
  const details = {
    key: key,
    type: type,
  };
  res.json(details);
}

async function sendWithTTL(
  details: object,
  key: string,
  redisConnection: RedisConnection,
  res: Response,
): Promise<void> {
  let ttl: number | undefined;
  try {
    ttl = await redisConnection.ttl(key);
  } catch (err) {
    // TTL is not fatal
    console.error(err);
  }
  res.json(Object.assign({ ttl }, details));
}

async function getKeyDetailsString(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const val = await logged('getKeyDetailsString', redisConnection.get(key));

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

  await sendWithTTL(details, key, redisConnection, res);
}

/** start index of the query parameter "index", 0 if missing or invalid */
function startIndex(req: Request): number {
  const startIdx = parseInt(middlewares.queryString(req, 'index') ?? '', 10);
  return isNaN(startIdx) || startIdx < 0 ? 0 : startIdx;
}

async function getKeyDetailsList(key: string, req: Request, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const startIdx = startIndex(req);
  const endIdx = startIdx + 19;
  const values = await logged('getKeyDetailsList', redisConnection.lrange(key, startIdx, endIdx));

  let i = startIdx;
  const items = values.map(function (item) {
    return {
      number: i++,
      value: item,
    };
  });
  const length = await logged('getKeyDetailsList', redisConnection.llen(key));
  const details = {
    key: key,
    type: 'list',
    items: items,
    beginning: startIdx <= 0,
    end: endIdx >= length - 1,
    length: length,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsHash(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const fieldRetrievalStrategy =
    config.get<number>('ui.maxHashFieldSize') > 0 ? getSizeLimitedHashFields : getAllHashFields;

  const fieldsAndValues = await logged('getKeyDetailsHash', fieldRetrievalStrategy(redisConnection, key));
  const details = {
    key: key,
    type: 'hash',
    data: fieldsAndValues,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

function getAllHashFields(redisConnection: RedisConnection, key: string): Promise<HashFields> {
  return redisConnection.hgetall(key);
}

async function getSizeLimitedHashFields(
  redisConnection: RedisConnection,
  key: string,
): Promise<HashFields | undefined> {
  const fieldNames = await logged('getKeyDetailsHash:keys', redisConnection.hkeys(key));
  const fieldsAndValues: HashFields = {};
  for (const fieldName of fieldNames) {
    const result = await getKeyDetailsHashField(key, fieldName, redisConnection);
    if (!result) return undefined;
    // if the strlen > 0 and the result value is undefined then we want to return an explicit
    // null value, so it can be interpreted as a deferred lookup value
    fieldsAndValues[fieldName] = result[0] < config.get<number>('ui.maxHashFieldSize') ? result[1] : null;
  }
  return fieldsAndValues;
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

async function getKeyDetailsHashField(
  key: string,
  field: string,
  redisConnection: RedisConnection,
): Promise<[number, string | null] | undefined> {
  const data = await logged(
    'getKeyDetailsHashField',
    redisConnection.eval(checkAndHGetScript, 2, key, field, config.get<number>('ui.maxHashFieldSize')),
  );
  // the script returns [[valueLength, value?]]
  return (data as [number, string | null][])[0];
}

async function getKeyDetailsReJSON(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const result = await logged('getKeyDetailsReJSON', redisConnection.call('JSON.GET', key));
  const details = {
    key: key,
    type: 'ReJSON-RL',
    value: result,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsSet(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const members = await logged('getKeyDetailsSet', redisConnection.smembers(key));
  const details = {
    key: key,
    type: 'set',
    members: members,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsZSet(key: string, req: Request, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const startIdx = startIndex(req);
  const endIdx = startIdx + 19;
  const values = await logged(
    'getKeyDetailsZSet - zrevrange',
    redisConnection.zrevrange(key, startIdx, endIdx, 'WITHSCORES'),
  );
  const items = mapZSetItems(values);

  let i = startIdx;
  items.forEach(function (item) {
    item.number = i++;
  });
  let length = 0;
  try {
    length = await redisConnection.zcount(key, '-inf', '+inf');
  } catch (errCount) {
    console.error('getKeyDetailsZSet - zcount', errCount);
  }
  const details = {
    key: key,
    type: 'zset',
    items: items,
    beginning: startIdx <= 0,
    end: endIdx >= length - 1,
    length: length,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsXSet(key: string, req: Request, res: Response): Promise<void> {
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
  const result = await logged(
    'getKeyDetailsXSet - xrange',
    redisConnection.call('XRANGE', [key, startIdx, '+', 'COUNT', itemCount]),
  );
  const items = mapXSetItems(result as [string, string[]][]);

  let i = 1;
  items.forEach(function (item) {
    item.number = i++;
  });

  let length = 0;
  try {
    length = await redisConnection.xlen(key);
  } catch (errLen) {
    console.error('getKeyDetailsXSet - xlen', errLen);
  }
  const details = {
    key: key,
    type: 'stream',
    items: items,
    beginning: startIdx,
    end: itemCount, // endIdx >= length - 1, TODO: last item's timestamp?
    length: length,
  };
  await sendWithTTL(details, key, redisConnection, res);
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

/** calls work with the connection given by the body field connectionField (routes without the parameter
 *  connectionId), answers with 404 if there is no connection with this id */
async function withBodyConnection(
  req: Request,
  res: Response,
  connectionField: string,
  work: () => Promise<void>,
): Promise<void> {
  const connectionId: unknown = middlewares.bodyOf(req)[connectionField];
  let found = false;
  middlewares.findConnection(
    req,
    res,
    () => {
      found = true;
    },
    String(connectionId),
  );
  if (found) await work();
}

// legacy
async function postAddListValueOld(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'stringValue', 'type']);
  if (!body) return;
  await withBodyConnection(req, res, 'listConnectionId', () =>
    addListValue(body.key, body.stringValue, body.type, res),
  );
}

async function postEditListValueOld(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['listKey', 'listIndex', 'listValue']);
  if (!body) return;
  await withBodyConnection(req, res, 'listConnectionId', () =>
    editListValue(body.listKey, body.listIndex, body.listValue, res),
  );
}

async function postAddSetMemberOld(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['setKey', 'setMemberName']);
  if (!body) return;
  await withBodyConnection(req, res, 'setConnectionId', () => addSetMember(body.setKey, body.setMemberName, res));
}

async function postEditSetMemberOld(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['setKey', 'setMember', 'setOldMember']);
  if (!body) return;
  await withBodyConnection(req, res, 'setConnectionId', () =>
    editSetMember(body.setKey, body.setMember, body.setOldMember, res),
  );
}

async function postEditZSetMemberOld(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['zSetKey', 'zSetScore', 'zSetValue', 'zSetOldValue']);
  if (!body) return;
  await withBodyConnection(req, res, 'zSetConnectionId', () =>
    editZSetMember(body.zSetKey, body.zSetScore, body.zSetValue, body.zSetOldValue, res),
  );
}

async function postEditHashFieldOld(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['hashKey', 'hashField', 'hashFieldValue']);
  if (!body) return;
  await withBodyConnection(req, res, 'hashConnectionId', () =>
    editHashField(body.hashKey, body.hashField, body.hashFieldValue, res),
  );
}

// legacy api end
// ===================

// ===================
// new v2
// ===================
// list
async function postAddListValue(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'value', 'type']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => addListValue(body.key, body.value, body.type, res));
}

async function postEditListValue(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'index', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editListValue(body.key, body.index, body.value, res));
}

async function postDeleteListValue(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'index']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editListValue(body.key, body.index, tombStone, res));
}

// sorted set
async function postAddZSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'score', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => addZSetMember(body.key, body.score, body.value, res));
}

async function postEditZSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'score', 'value', 'oldValue']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () =>
    editZSetMember(body.key, body.score, body.value, body.oldValue, res),
  );
}

async function postDeleteZSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editZSetMember(body.key, 0, tombStone, body.value, res));
}

// stream
async function postAddXSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'timestamp', 'field', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () =>
    addXSetMember(body.key, body.timestamp, body.field, body.value, res),
  );
}

// not allowed in redis currently
// function postEditXSetMember (req, res, next)

async function postDeleteXSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'timestamp']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => deleteXSetMember(body.key, body.timestamp, res));
}

// hash
async function getHashField(req: Request, res: Response): Promise<void> {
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

  const data = await logged('getHashField', redisConnection.hget(key, field));
  res.json({
    key: key,
    field: field,
    data: data,
  });
}

function postAddHashField(req: Request, res: Response): Promise<void> {
  return postEditHashField(req, res);
}

async function postEditHashField(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'field', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editHashField(body.key, body.field, body.value, res));
}

async function postDeleteHashField(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'field']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editHashField(body.key, body.field, tombStone, res));
}

// set
async function postAddSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => addSetMember(body.key, body.value, res));
}

async function postEditSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'value', 'oldValue']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editSetMember(body.key, body.value, body.oldValue, res));
}

async function postDeleteSetMember(req: Request, res: Response): Promise<void> {
  const body = bodyFields(req, res, ['key', 'value']);
  if (!body) return;
  await withBodyConnection(req, res, 'connectionId', () => editSetMember(body.key, tombStone, body.value, res));
}

// end new api v2
// ========

async function addSetMember(key: string, member: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  await logged('addSetMember', redisConnection.sadd(key, myutil.decodeHTMLEntities(member)));
  res.send('ok');
}

async function addListValue(key: string, value: string, type: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const decodedString = myutil.decodeHTMLEntities(value);
  switch (type) {
    case 'lpush':
      await logged('addListValue', redisConnection.lpush(key, decodedString));
      break;
    case 'rpush':
      await logged('addListValue', redisConnection.rpush(key, decodedString));
      break;
    default: {
      const err = new Error('invalid type');
      console.error('addListValue', err);
      throw err;
    }
  }
  res.send('ok');
}

async function editListValue(key: string, index: string, value: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const decodedString = myutil.decodeHTMLEntities(value);
  // for deletion - first set this specific index to TOMBSTONE and then delete all TOMBSTONES
  // otherwise all list entries with this old value will be deleted...
  await logged('editListValue', redisConnection.lset(key, index, decodedString));
  if (decodedString === tombStone) {
    await logged('removeListValue', redisConnection.lrem(key, 0, decodedString));
  }
  res.send('ok');
}

async function editSetMember(key: string, member: string, oldMember: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const decodedOld = myutil.decodeHTMLEntities(oldMember);
  if (member === tombStone) {
    await logged('editSetMember - srem', redisConnection.srem(key, decodedOld));
    res.send('ok');
    return;
  }
  // add the new member first and remove the old one only afterwards, so the old member is
  // kept if the new one cannot be added
  const decodedMember = myutil.decodeHTMLEntities(member);
  await logged('editSetMember - sadd', redisConnection.sadd(key, decodedMember));
  if (decodedMember !== decodedOld) {
    await logged('editSetMember - srem', redisConnection.srem(key, decodedOld));
  }
  res.send('ok');
}

async function addZSetMember(key: string, score: number | string, value: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  await logged('addZSetMember', redisConnection.zadd(key, score, myutil.decodeHTMLEntities(value)));
  res.send('ok');
}

async function editZSetMember(
  key: string,
  score: number | string,
  value: string,
  oldValue: string,
  res: Response,
): Promise<void> {
  const redisConnection = connectionOf(res);
  const decodedOld = myutil.decodeHTMLEntities(oldValue);
  if (value === tombStone) {
    await logged('editZSetMember', redisConnection.zrem(key, decodedOld));
    res.send('ok');
    return;
  }
  // add the new member first and remove the old one only afterwards, so the old member is
  // kept if the new one cannot be added (e.g. invalid score)
  const decodedValue = myutil.decodeHTMLEntities(value);
  await logged('editZSetMember', redisConnection.zadd(key, score, decodedValue));
  if (decodedValue !== decodedOld) {
    await logged('editZSetMember', redisConnection.zrem(key, decodedOld));
  }
  res.send('ok');
}

/**
 *  Stream related functions (XSet) - only add and delete allowed, no edit
 */

async function addXSetMember(
  key: string,
  timestamp: string,
  field: string,
  value: string,
  res: Response,
): Promise<void> {
  const redisConnection = connectionOf(res);
  const decodedField = myutil.decodeHTMLEntities(field);
  const decodedValue = myutil.decodeHTMLEntities(value);
  await logged('addXSetMember', redisConnection.xadd(key, timestamp, decodedField, decodedValue));
  res.send('ok');
}

async function deleteXSetMember(key: string, timestamp: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  /* WARNING:
   * InRedis 5.0.4, deleting the latest key screws up XREAD clients!
   * See this thread:
   * https://stackoverflow.com/questions/55497990/redis-streams-inconsistent-behavior-of-blocking-xread-after-xdel
   *
   * Posible solution: use a LUA script to check if we're deleting the latest and call XSETID in an atomic delete call?
   */
  await logged('deleteXSetMember', redisConnection.xdel(key, timestamp));
  console.log(`deleted from xset ${key} timestamp ${timestamp}`);
  res.send('ok');
}

async function editHashField(key: string, field: string, value: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const decodedField = myutil.decodeHTMLEntities(field);
  const decodedValue = myutil.decodeHTMLEntities(value);
  if (value === tombStone) {
    await logged('editHashField - hdel error: ', redisConnection.hdel(key, decodedField));
    console.debug(`key ${key} attribute ${decodedField} deleted`);
  } else {
    const count = await logged('editHashField - hset error: ', redisConnection.hset(key, decodedField, decodedValue));
    console.debug(`key ${key} attribute ${decodedField} ${count === 0 ? 'modified' : 'added'}`);
  }
  res.send('ok');
}

async function postKey(req: Request, res: Response): Promise<void> {
  const action = req.query['action'];
  if (action === 'delete') {
    await deleteKey(req, res);
  } else if (action === 'patch' || middlewares.bodyOf(req)['action'] === 'patch') {
    await renameKey(req, res);
  } else if (action === 'decode') {
    await decodeKey(req, res);
  } else {
    await saveKey(req, res);
  }
}

async function saveKey(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  const body = middlewares.bodyOf(req);
  const stringValue = body['stringValue'];
  if (typeof stringValue !== 'string') {
    res.status(400).send('Missing "stringValue"');
    return;
  }

  console.log(`saving key "${key}"`);
  const keyType = await logged('saveKey', redisConnection.type(key));
  const value = myutil.decodeHTMLEntities(stringValue);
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
      return posKeyDetailsString(key, value, req, res);
    case 'list':
      return addListValue(key, value, 'lpush', res);
    case 'set':
      return addSetMember(key, value, res);
    case 'zset':
      return addZSetMember(key, score, value, res);
    case 'stream':
      return addXSetMember(key, timestamp, fieldValue, value, res);
    case 'hash':
      return editHashField(key, field, value, res);
    case 'ReJSON-RL':
      return editReJSONData(key, value, req, res);
    default:
      throw new Error('Unhandled type ' + (typeof type === 'string' ? type : JSON.stringify(type)));
  }
}

async function decodeKey(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);

  const val = await logged('decodeKey', redisConnection.get(key));
  if (val === null) {
    res.status(404).send(`Key "${key}" not found`);
    return;
  }
  const decoded = Buffer.from(val, 'base64').toString('ascii');
  res.send(decoded);
}

function encodeString(req: Request, res: Response): void {
  const val = param(req, 'stringValue');
  const encoded = Buffer.from(val).toString('base64');
  res.send(encoded);
}

async function deleteKey(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  console.log(`deleting key "${key}"`);
  await logged('deleteKey', redisConnection.del(key));
  res.send('ok');
}

async function renameKey(req: Request, res: Response): Promise<void> {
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
    await logged('renameKey::rename', redisConnection.rename(keyOld, keyNew));
    res.json('ok');
    return;
  }
  const renamed = await logged('renameKey::renamenx', redisConnection.renamenx(keyOld, keyNew));
  if (renamed === 0) {
    res.json({ error: { code: 'ERR_KEY_EXISTS', title: `Key with name "${keyNew}" already exists` } });
  } else {
    res.json('ok');
  }
}

async function posKeyDetailsString(key: string, value: string, req: Request, res: Response): Promise<void> {
  if (!middlewares.appLocals(req.app).noLogData) console.log('new value for key: ', value);
  const redisConnection = connectionOf(res);
  await logged('posKeyDetailsString', redisConnection.set(key, value));
  res.send('OK');
}

async function editReJSONData(key: string, value: string, req: Request, res: Response): Promise<void> {
  if (!middlewares.appLocals(req.app).noLogData) console.log('new value for key: ', value);
  const redisConnection = connectionOf(res);
  await logged('editReJSONData', redisConnection.call('JSON.SET', key, '.', value));
  res.send('OK');
}

async function getKeys(req: Request, res: Response): Promise<void> {
  const prefix = param(req, 'keyPrefix');
  const limit = Number(req.params['limit']) || 100;
  const redisConnection = connectionOf(res);
  console.log(`loading keys by prefix "${prefix}"`);
  const found = await logged('getKeys', redisConnection.keys(prefix));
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
}

async function getKeysTree(req: Request, res: Response, next: NextFunction): Promise<void> {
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

async function postKeys(req: Request, res: Response, next: NextFunction): Promise<void> {
  const action: unknown = req.query['action'];
  if (action === 'delete') {
    await deleteKeys(param(req, 'key'), res);
  } else {
    next(new Error("Invalid action '" + String(action) + "'"));
  }
}

async function deleteKeys(keyQuery: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  console.log(`deleting keys by prefix "${keyQuery}"`);
  const keys = await logged('deleteKeys', redisConnection.keys(keyQuery));
  // at most 10 keys deleted at the same time
  for (let i = 0; i < keys.length; i += 10) {
    await logged('deleteKeys', Promise.all(keys.slice(i, i + 10).map((key) => redisConnection.del(key))));
  }
  res.send('ok');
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
