// e2e: the docs UI of the API v3 (Scalar) renders under the Content-Security-Policy of the app and makes no requests
// to other sites (the fixture fails the test on CSP violations and page errors)

import { test, expect } from './fixtures.js';

test('the API docs show the OpenAPI document', async ({ page, app }) => {
  const otherSites = [];
  page.on('request', (req) => {
    if (!req.url().startsWith(app.baseUrl) && !req.url().startsWith('data:') && !req.url().startsWith('blob:')) {
      otherSites.push(req.url());
    }
  });
  await page.goto('./api/docs');
  await expect(page).toHaveTitle('Redis Commander API');
  await expect(page.getByRole('heading', { name: 'Redis Commander API' }).first()).toBeVisible();
  expect(otherSites, 'requests to other sites').toEqual([]);
});
