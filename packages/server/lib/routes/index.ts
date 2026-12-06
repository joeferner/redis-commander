import type { Express } from 'express';
import home from './home.js';
import apiv1 from './apiv1.js';
import tools from './tools.js';

export default function (app: Express, urlPrefix: string): void {
  app.use(`${urlPrefix}/`, home());
  const apiRoutes = apiv1(app);
  app.use(`${urlPrefix}/apiv1`, apiRoutes.apiv1);
  app.use(`${urlPrefix}/apiv2`, apiRoutes.apiv2);
  app.use(`${urlPrefix}/tools`, tools());
}
