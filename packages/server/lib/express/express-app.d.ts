// Method lib/app.ts adds to the Express app, used by the routes as req.app.saveConfig().

import type { ConfigWithConnections } from '../types.js';

declare global {
  namespace Express {
    interface Application {
      /** saves the connections of the config object, does nothing with the config key "noSave" */
      saveConfig(config: ConfigWithConnections): Promise<void>;
    }
  }
}
