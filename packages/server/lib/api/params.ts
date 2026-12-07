// Parameter decorators of the controllers for the state of the app (app.locals, set by lib/app.ts)

import { CovenixError, QueryParam, createParamDecorator } from 'covenix';
import type { ConnectionWrapper } from '../connections.js';
import { appLocals } from '../express/middlewares.js';
import type { SaveConfig } from '../services/connections.js';
import type { RedisConnection } from '../types.js';

/** the Redis connections of the app */
export const RedisConnections = createParamDecorator<ConnectionWrapper>(
  ({ req }) => appLocals(req.app).redisConnections,
);

/** saves the connections of the config (does nothing with the config key "noSave") */
export const SaveConnections = createParamDecorator<SaveConfig>(
  ({ req }) =>
    (cfg) =>
      req.app.saveConfig(cfg),
);

/** the Redis connection of the path parameter "connectionId", 404 if there is none */
export const ConnectionOfPath = createParamDecorator<RedisConnection>(({ req }) => {
  const connectionId = req.params['connectionId'];
  const connection =
    typeof connectionId === 'string' ? appLocals(req.app).redisConnections.findByConnectionId(connectionId) : undefined;
  if (!connection) throw new CovenixError(404, `No connection ${String(connectionId)}`);
  return connection;
});

/** true in read-only mode (redis.readOnly) */
export const ReadOnlyMode = createParamDecorator<boolean>(({ req }) => appLocals(req.app).redisReadOnly);

/** injects the whole query string parsed by @Query (covenix does it without a name, its typings require one)
 *  TODO: use @QueryParam() once its name is optional: https://github.com/joeferner/covenix/issues/63
 */
export const QueryObject = QueryParam as unknown as () => ParameterDecorator;
