// sign-in with the token of an identity provider (SSO): the provider redirects to /sso, which passes the token to the
// web client in the fragment of the url; the client signs in with it and removes it from the url

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { test, expect, treeNode, keyTree } from './fixtures.js';

const SSO_SECRET = 'sso-shared-secret-for-e2e';
const SSO_ISSUER = 'https://idp.example.com';

test.use({
  appArgs: ['--http-auth-username', 'admin', '--http-auth-password', 'secret'],
  appEnv: { SSO_ENABLED: 'true', SSO_JWT_SECRET: SSO_SECRET, SSO_ISSUER },
});

/** a token of the identity provider; unique (jwtid): tokens signed in the same second would be equal, and the server
 *  refuses a token used before */
function ssoToken(options = {}) {
  return jwt.sign({ email: 'user@example.com' }, SSO_SECRET, {
    issuer: SSO_ISSUER,
    subject: 'user-1',
    expiresIn: 60,
    jwtid: randomUUID(),
    algorithm: 'HS256',
    ...options,
  });
}

test.describe('SSO', () => {
  test('signs in with the token of the identity provider', async ({ page, redis }) => {
    await redis.set('k', 'v');
    await page.goto(`./sso?access_token=${encodeURIComponent(ssoToken())}`);
    await expect(keyTree(page)).toBeAttached();
    await expect(treeNode(page, 'k')).toBeVisible();
    // the token left the url
    expect(new URL(page.url()).hash).toBe('');
    expect(page.url()).not.toContain('access_token');
  });

  test('accepts the token in a POST body (form post of the identity provider)', async ({ page }) => {
    await page.goto('./healthcheck');
    await page.setContent(
      `<form method="post" action="${new URL('./sso', page.url())}"><input name="access_token" value="${ssoToken()}"></form>`,
    );
    await page.locator('form').evaluate((form) => form.submit());
    await expect(keyTree(page)).toBeAttached();
  });

  test('shows why a token was refused, the sign-in with password stays', async ({ page }) => {
    await page.goto(`./sso?access_token=${encodeURIComponent(ssoToken({ issuer: 'https://evil.example.com' }))}`);
    await expect(page.getByRole('alert')).toContainText('The sign-in with your identity provider failed');
    await page.getByRole('textbox', { name: 'Username' }).fill('admin');
    await page.getByRole('textbox', { name: 'Password' }).fill('secret');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(keyTree(page)).toBeAttached();
  });
});
