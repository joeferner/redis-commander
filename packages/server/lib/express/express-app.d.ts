// Methods lib/app.ts adds to the Express app, used by the routes as req.app.saveConfig() and
// req.app.logout().

import type { ConfigWithConnections } from '../types.js';

declare global {
  namespace Express {
    interface Application {
      /** saves the connections of the config object, does nothing with the config key "noSave" */
      saveConfig(config: ConfigWithConnections): Promise<void>;
      /** closes the connection with this id and removes it from the list of connections,
       *  false if there is no connection with this id */
      logout(connectionId: string): boolean;
    }
  }
}
