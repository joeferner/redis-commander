import type { Application, NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppLocals, RedisConnection } from '../types.js';

/** the res.locals set by findConnection() */
interface ConnectionLocals {
  connection: RedisConnection;
  connectionId: string;
}

/** the app.locals of the Express app with their types (set by lib/app.ts) */
function appLocals(app: Application): AppLocals {
  return app.locals as AppLocals;
}

/** the connection found by findConnection() (routes with the parameter connectionId) */
function connectionLocals(res: Response): ConnectionLocals {
  return res.locals as ConnectionLocals;
}

/** the parsed request body (JSON or form), an empty object without a body */
function bodyOf(req: Request): Record<string, unknown> {
  return (req.body ?? {}) as Record<string, unknown>;
}

/** a query parameter given once, undefined if it is missing or given more than once */
function queryString(req: Request, name: string): string | undefined {
  const value = req.query[name];
  return typeof value === 'string' ? value : undefined;
}

/** wraps an async route handler: Express 4 does not handle rejected promises, they are passed to next().
 *  Not needed anymore with Express 5. */
function asyncHandler(handler: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler {
  return function (req, res, next) {
    handler(req, res, next).catch(next);
  };
}

/** this express middleware checks if the global readOnly flag for redis connections
 *  is set and returns an HTTP 403 if found true.
 *  This middleware should be used on all API routes that modify data inside redis server
 *  and should not be allowed while redis-commander is startet read-only.
 *
 *  @param req Express request object
 *  @param res Express response object
 *  @param next next Express middleware function to call on success
 */
function checkReadOnlyMode(req: Request, res: Response, next: NextFunction): void {
  if (appLocals(req.app).redisReadOnly) {
    res.status(403).json({ status: 'FAIL', message: 'read-only mode' });
    return;
  }
  next();
}

/** method called to extract url parameter 'connectionId' from all routes.
 *  The connection object found is attached to the res.locals.connection variable for all
 *  following routes to work with. The connectionId param is attached to res.locals.connectionId.
 *
 *  This method exits with JSON error response if no connection is found.
 *
 * @param req Express request object
 * @param res Express response object
 * @param next The next middleware function to call
 * @param connectionId The value of the connectionId parameter.
 */
function findConnection(req: Request, res: Response, next: NextFunction, connectionId: string): void {
  const connection = appLocals(req.app).redisConnections.findByConnectionId(connectionId);
  res.locals.connection = connection;
  if (!connection) {
    console.error('Connection with id ' + connectionId + ' not found, requested by url ' + req.originalUrl);
    printError(res, next, null, req.originalUrl);
    return;
  }
  res.locals.connectionId = connectionId;

  // try to reconnect if it is an optional connection and not connected right now
  if (connection.status === 'end' && connection.options.isOptional) {
    // a failed connect is reported by the "error" event of the client (lib/connections.ts setUpConnection())
    connection.connect().catch(() => undefined);
  }
  next();
}

/** print error message server side and return an HTTP page with text error message to the client.
 *
 * @param res Express response object
 * @param next Express next middleware function
 * @param err optional error objet to extract error message from for logging
 * @param errFuncName name of function or url the error occured
 */
function printError(res: Response, next: NextFunction | null | undefined, err: unknown, errFuncName: string): void {
  console.error('On ' + errFuncName + ': - no connection');
  if (err) {
    console.error('Got error ' + JSON.stringify(err));
    if (typeof next === 'function') next(err);
    else res.send('ERROR: Invalid Connection: ' + JSON.stringify(err));
  } else {
    res.status(404).end('Not Found');
  }
}

export {
  appLocals,
  asyncHandler,
  bodyOf,
  checkReadOnlyMode,
  connectionLocals,
  findConnection,
  printError,
  queryString,
  type ConnectionLocals,
};
