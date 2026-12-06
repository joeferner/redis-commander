// Parameter decorators of the controllers for the state of the app (app.locals, set by lib/app.ts)

import { createParamDecorator } from 'covenix';
import type { ConnectionWrapper } from '../connections.js';
import { appLocals } from '../express/middlewares.js';
import type { SaveConfig } from '../services/connections.js';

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
