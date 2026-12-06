// Legacy API (/apiv1, /apiv2): request parsing and the response formats of the old UI. The Redis work
// is done by the services in lib/services. Quirks of these routes the old UI depends on stay here, not
// in the services: HTML entities in values are decoded, the value REDISCOMMANDERTOMBSTONE deletes,
// stream entries show only their first field.
import * as myutil from '../util.js';
import config from 'config';
import express, { type Application, type NextFunction, type Request, type Response, type Router } from 'express';
import * as middlewares from '../express/middlewares.js';
import { asyncHandler } from '../express/middlewares.js';
import type { RedisConnection } from '../types.js';
import * as execService from '../services/exec.js';
import * as hashService from '../services/hash.js';
import * as keyService from '../services/keys.js';
import * as listService from '../services/list.js';
import * as rejsonService from '../services/rejson.js';
import * as serverService from '../services/server.js';
import * as setService from '../services/set.js';
import * as streamService from '../services/stream.js';
import * as stringService from '../services/string.js';
import * as zsetService from '../services/zset.js';

/** a value of an edit route meaning: delete the element */
const tombStone = 'REDISCOMMANDERTOMBSTONE';

// Simple RegEx to decide if String or Binary, test for first control characters
// ref for possible groups https://github.com/slevithan/xregexp/blob/master/tools/output/categories.js
// Exclude "normal" text control chars:  Tab (\x9), LineFeed (\xA), CarriageReturn (\xD),
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const ControlCharRegEx = new RegExp('[\0-\x08\x0B\x0C\x0E-\x1F\x7F]');

/** number of elements of lists, sorted sets and streams per page */
const PAGE_SIZE = 20;

let rootPattern: string;

/** a node of the key tree (jstree) */
interface KeyTreeNode {
  id: string;
  text: string;
  count: number;
  keyName: string;
  children?: boolean;
  rel?: string;
  state?: { opened: boolean };
}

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
    res.json({ data: [await serverService.getServerInfo(connection)] });
  } else if (redisConnections.getList().length > 0) {
    // info of all servers, a server not available is marked as disabled
    res.json({ data: await Promise.all(redisConnections.getList().map(serverService.getServerInfo)) });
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
  let nodeInfo;
  try {
    nodeInfo = await serverService.getClusterNodes(connection);
  } catch (err) {
    console.error(`Error checking cluster info for a connection: ${connectionId} - ${JSON.stringify(err)}`);
    res.json({ error: 'error reading cluster node info from server' });
    return;
  }
  res.json({ data: nodeInfo });
}

// this needs special handling for read-only mode. Must check all commands and classify
// if command to view or manipulate data...
async function postExec(req: Request, res: Response): Promise<void> {
  const cmd = middlewares.bodyOf(req)['cmd'];
  if (typeof cmd !== 'string' || cmd.trim() === '') {
    res.status(400).json({ data: 'ERROR: Missing command, expected parameter "cmd"' });
    return;
  }
  let results;
  try {
    results = await execService.runCommand(connectionOf(res), cmd, middlewares.appLocals(req.app).redisReadOnly);
  } catch (err) {
    const message = myutil.errorMessage(err);
    res.json({ data: err instanceof execService.CommandRefusedError ? `ERROR: ${message}` : message });
    return;
  }
  res.json({ data: results });
}

/** this method returns a list with a list of active redis commands that can be sent
 *  via POST /exec route. It is used to initialise client-side CmdParser.
 *  There is no client side check to filter commands send via exec throu this list.
 *
 *  @param req express request object
 *  @param res express response object
 */
function getRedisCommands(req: Request, res: Response): void {
  res.json({ data: execService.commandNames(middlewares.appLocals(req.app).redisReadOnly) });
}

async function getKeyDetails(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  const redisConnection = connectionOf(res);
  console.log(`loading key "${key}" from "${middlewares.connectionLocals(res).connectionId}"`);
  const type = await keyService.getKeyType(redisConnection, key);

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
    ttl = await keyService.getKeyTTL(redisConnection, key);
  } catch (err) {
    // TTL is not fatal
    console.error(err);
  }
  res.json(Object.assign({ ttl }, details));
}

async function getKeyDetailsString(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const val = await stringService.getString(redisConnection, key);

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
  const endIdx = startIdx + PAGE_SIZE - 1;
  const { items, length } = await listService.getListPage(redisConnection, key, startIdx, PAGE_SIZE);
  const details = {
    key: key,
    type: 'list',
    items: items.map((value, i) => ({ number: startIdx + i, value })),
    beginning: startIdx <= 0,
    end: endIdx >= length - 1,
    length: length,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsHash(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const fieldsAndValues = await hashService.getHashFields(
    redisConnection,
    key,
    config.get<number>('ui.maxHashFieldSize'),
  );
  const details = {
    key: key,
    type: 'hash',
    data: fieldsAndValues,
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsReJSON(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const details = {
    key: key,
    type: 'ReJSON-RL',
    value: await rejsonService.getJson(redisConnection, key),
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsSet(key: string, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const details = {
    key: key,
    type: 'set',
    members: await setService.getSetMembers(redisConnection, key),
  };
  await sendWithTTL(details, key, redisConnection, res);
}

async function getKeyDetailsZSet(key: string, req: Request, res: Response): Promise<void> {
  const redisConnection = connectionOf(res);
  const startIdx = startIndex(req);
  const endIdx = startIdx + PAGE_SIZE - 1;
  const { items, length } = await zsetService.getZSetPage(redisConnection, key, startIdx, PAGE_SIZE);
  const details = {
    key: key,
    type: 'zset',
    items: items.map((item, i) => ({ score: item.score, value: item.value, number: startIdx + i })),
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

  const { entries, length } = await streamService.getStreamPage(redisConnection, key, startIdx, PAGE_SIZE);
  const details = {
    key: key,
    type: 'stream',
    // the old UI shows only the first field of an entry
    items: entries.map((entry, i) => ({
      timestamp: entry.id,
      field: entry.fields[0]?.[0],
      value: entry.fields[0]?.[1],
      number: i + 1,
    })),
    beginning: startIdx,
    end: PAGE_SIZE, // endIdx >= length - 1, TODO: last item's timestamp?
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
  await withBodyConnection(req, res, 'connectionId', async () => {
    await streamService.removeStreamEntry(connectionOf(res), body.key, body.timestamp);
    console.log(`deleted from xset ${body.key} timestamp ${body.timestamp}`);
    res.send('ok');
  });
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

  console.log(
    `loading hash field "${field}" for key "${key}" from "${middlewares.connectionLocals(res).connectionId}"`,
  );
  res.json({
    key: key,
    field: field,
    data: await hashService.getHashField(connectionOf(res), key, field),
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
  await setService.addSetMember(connectionOf(res), key, myutil.decodeHTMLEntities(member));
  res.send('ok');
}

async function addListValue(key: string, value: string, type: string, res: Response): Promise<void> {
  if (type !== 'lpush' && type !== 'rpush') {
    const err = new Error('invalid type');
    console.error('addListValue', err);
    throw err;
  }
  const end = type === 'lpush' ? 'head' : 'tail';
  await listService.pushListValue(connectionOf(res), key, myutil.decodeHTMLEntities(value), end);
  res.send('ok');
}

async function editListValue(key: string, index: string, value: string, res: Response): Promise<void> {
  const decodedString = myutil.decodeHTMLEntities(value);
  if (decodedString === tombStone) {
    await listService.removeListValue(connectionOf(res), key, index);
  } else {
    await listService.setListValue(connectionOf(res), key, index, decodedString);
  }
  res.send('ok');
}

async function editSetMember(key: string, member: string, oldMember: string, res: Response): Promise<void> {
  const decodedOld = myutil.decodeHTMLEntities(oldMember);
  if (member === tombStone) {
    await setService.removeSetMember(connectionOf(res), key, decodedOld);
  } else {
    await setService.replaceSetMember(connectionOf(res), key, decodedOld, myutil.decodeHTMLEntities(member));
  }
  res.send('ok');
}

async function addZSetMember(key: string, score: number | string, value: string, res: Response): Promise<void> {
  await zsetService.addZSetMember(connectionOf(res), key, score, myutil.decodeHTMLEntities(value));
  res.send('ok');
}

async function editZSetMember(
  key: string,
  score: number | string,
  value: string,
  oldValue: string,
  res: Response,
): Promise<void> {
  const decodedOld = myutil.decodeHTMLEntities(oldValue);
  if (value === tombStone) {
    await zsetService.removeZSetMember(connectionOf(res), key, decodedOld);
  } else {
    await zsetService.replaceZSetMember(connectionOf(res), key, decodedOld, myutil.decodeHTMLEntities(value), score);
  }
  res.send('ok');
}

async function addXSetMember(
  key: string,
  timestamp: string,
  field: string,
  value: string,
  res: Response,
): Promise<void> {
  const fields: [string, string][] = [[myutil.decodeHTMLEntities(field), myutil.decodeHTMLEntities(value)]];
  await streamService.addStreamEntry(connectionOf(res), key, timestamp, fields);
  res.send('ok');
}

async function editHashField(key: string, field: string, value: string, res: Response): Promise<void> {
  const decodedField = myutil.decodeHTMLEntities(field);
  if (value === tombStone) {
    await hashService.removeHashField(connectionOf(res), key, decodedField);
    console.debug(`key ${key} attribute ${decodedField} deleted`);
  } else {
    const added = await hashService.setHashField(
      connectionOf(res),
      key,
      decodedField,
      myutil.decodeHTMLEntities(value),
    );
    console.debug(`key ${key} attribute ${decodedField} ${added ? 'added' : 'modified'}`);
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
  const keyType = await keyService.getKeyType(redisConnection, key);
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
      if (!middlewares.appLocals(req.app).noLogData) console.log('new value for key: ', value);
      await stringService.setString(redisConnection, key, value);
      res.send('OK');
      return;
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
      if (!middlewares.appLocals(req.app).noLogData) console.log('new value for key: ', value);
      await rejsonService.setJson(redisConnection, key, value);
      res.send('OK');
      return;
    default:
      throw new Error('Unhandled type ' + (typeof type === 'string' ? type : JSON.stringify(type)));
  }
}

async function decodeKey(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  const val = await stringService.getString(connectionOf(res), key);
  if (val === null) {
    res.status(404).send(`Key "${key}" not found`);
    return;
  }
  res.send(Buffer.from(val, 'base64').toString('ascii'));
}

function encodeString(req: Request, res: Response): void {
  const val = param(req, 'stringValue');
  const encoded = Buffer.from(val).toString('base64');
  res.send(encoded);
}

async function deleteKey(req: Request, res: Response): Promise<void> {
  const key = param(req, 'key');
  console.log(`deleting key "${key}"`);
  await keyService.deleteKey(connectionOf(res), key);
  res.send('ok');
}

async function renameKey(req: Request, res: Response): Promise<void> {
  const keyOld = param(req, 'key');
  const body = middlewares.bodyOf(req);
  const keyNew = String(body['key']);
  const force = body['force'];

  console.log(`rename key "${keyOld}" to "${keyNew}" (force=${String(force)})`);
  if (keyOld.localeCompare(keyNew) === 0) {
    res.json('ok');
    return;
  }

  const renamed = await keyService.renameKey(connectionOf(res), keyOld, keyNew, force === true || force === 'true');
  if (!renamed) {
    res.json({ error: { code: 'ERR_KEY_EXISTS', title: `Key with name "${keyNew}" already exists` } });
  } else {
    res.json('ok');
  }
}

async function getKeys(req: Request, res: Response): Promise<void> {
  const prefix = param(req, 'keyPrefix');
  const limit = Number(req.params['limit']) || 100;
  const redisConnection = connectionOf(res);
  console.log(`loading keys by prefix "${prefix}"`);
  const found = await keyService.findKeys(redisConnection, prefix);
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

async function getKeysTree(req: Request, res: Response): Promise<void> {
  // the route /keystree/:connectionId has no keyPrefix
  const prefix: string | undefined = req.params['keyPrefix'];
  const { connection: redisConnection, connectionId } = middlewares.connectionLocals(res);
  console.log(`loading keys by prefix "${prefix}"`);
  const search = prefix ? prefix.replace(/[*[\]?\\]/g, '\\$&') + '*' : rootPattern;

  let entries;
  try {
    entries = await keyService.getKeyTree(redisConnection, search, prefix ?? '', redisConnection.options.foldingChar);
  } catch (e) {
    if (!(e instanceof keyService.KeyTreeError)) throw e;
    console.log(`Cannot group keys for treeview, used MULTI command before? - ` + e.message);
    res.status(400).send({ success: false, message: 'Error getting sub keys for this tree' + e.message });
    return;
  }

  const nodes = entries.map((entry): KeyTreeNode => {
    // must provide unique id over all connections for jstree to work correctly
    const node: KeyTreeNode = {
      id: connectionId + ':' + (prefix ? prefix : '') + entry.name,
      text: entry.name,
      count: entry.count,
      keyName: entry.name,
    };
    if (entry.folder) node.children = true;
    if (entry.type !== undefined) node.rel = entry.type;
    if (entry.size) node.text += ' (' + entry.size + ')';
    return node;
  });

  nodes
    .sort(function (a, b) {
      return a.text > b.text ? 1 : -1;
    })
    .forEach(function (node) {
      // add count text if it is a "folder" (key prefix with multiple sub keys)
      if (node.count !== 0) {
        node.text += '* (' + node.count + ')';
        node.state = {
          opened: false,
        };
      }
    });

  res.json({ data: nodes });
}

async function postKeys(req: Request, res: Response, next: NextFunction): Promise<void> {
  const action: unknown = req.query['action'];
  if (action === 'delete') {
    const keyQuery = param(req, 'key');
    console.log(`deleting keys by prefix "${keyQuery}"`);
    await keyService.deleteKeys(connectionOf(res), keyQuery);
    res.send('ok');
  } else {
    next(new Error("Invalid action '" + String(action) + "'"));
  }
}
