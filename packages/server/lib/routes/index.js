import home from './home.js';
import apiv1 from './apiv1.js';
import tools from './tools.js';

export default function (app, urlPrefix) {
  app.use(`${urlPrefix}/`, home());
  let apiRoutes = apiv1(app);
  app.use(`${urlPrefix}/apiv1`, apiRoutes.apiv1);
  app.use(`${urlPrefix}/apiv2`, apiRoutes.apiv2);
  app.use(`${urlPrefix}/tools`, tools());
}
