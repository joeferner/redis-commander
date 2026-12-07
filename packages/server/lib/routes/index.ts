import type { Express } from 'express';
import { deprecated } from '../express/deprecation.js';
import home from './home.js';
import apiv1 from './apiv1.js';
import tools from './tools.js';

export default function (app: Express, urlPrefix: string): void {
  // the JSON routes of the old UI are deprecated, replaced by the API v3 (see express/deprecation.ts)
  const deprecation = deprecated(urlPrefix);
  app.use(`${urlPrefix}/`, home(deprecation));
  const apiRoutes = apiv1(app);
  app.use(`${urlPrefix}/apiv1`, deprecation, apiRoutes.apiv1);
  app.use(`${urlPrefix}/apiv2`, deprecation, apiRoutes.apiv2);
  app.use(`${urlPrefix}/tools`, tools(deprecation));
}
