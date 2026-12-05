'use strict';

// sign-in with http auth enabled, then use the UI with the session tokens

const fs = require('fs');
const { test, expect, treeNode, connectionId } = require('./fixtures');

const USER = 'admin';
const PASSWORD = 'secret';

test.use({ appArgs: ['--http-auth-username', USER, '--http-auth-password', PASSWORD] });

test.describe('sign-in', () => {
  const modal = (page) => page.locator('#signinModal');

  async function signIn(page, password = PASSWORD) {
    await modal(page).locator('#signinUsername').fill(USER);
    await modal(page).locator('#signinPassword').fill(password);
    await modal(page).getByRole('button', { name: 'Sign In' }).click();
  }

  test('asks for credentials before showing the keys', async ({ page, redis }) => {
    await redis.set('secret-key', 'v');
    await page.goto('./');
    await expect(modal(page)).toBeVisible();
    await expect(treeNode(page, 'secret-key')).toHaveCount(0);
  });

  test('refuses a wrong password', async ({ page }) => {
    await page.goto('./');
    const messages = [];
    page.on('dialog', (dialog) => {
      messages.push(dialog.message());
      dialog.accept();
    });
    await signIn(page, 'wrong');
    await expect.poll(() => messages).toEqual(['Sign-In Failed']);
    await expect(modal(page)).toBeVisible();
  });

  test('shows the keys after sign-in, values can be viewed and edited', async ({ page, redis }) => {
    await redis.set('str', 'old');
    await page.goto('./');
    await signIn(page);
    await expect(modal(page)).toBeHidden();
    await expect(treeNode(page, `local (${connectionId.slice(2)})`)).toBeVisible();

    await treeNode(page, 'str').click();
    await expect(page.locator('#stringValue')).toHaveValue('old');
    await page.locator('#stringValue').fill('new');
    await page.locator('#editStringForm').getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.get('str')).toBe('new');
  });

  test('export and import work with the single use query tokens', async ({ page, redis }) => {
    await redis.set('k', 'v');
    await page.goto('./');
    await signIn(page);
    await expect(treeNode(page, 'k')).toBeVisible();

    for (let i = 0; i < 2; i++) {
      // the second export needs the new query token fetched after the first one
      await page.getByText('More...').click();
      await page.getByRole('link', { name: 'Export' }).click();
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#redisExportForm').getByRole('button', { name: 'Export' }).click();
      const download = await downloadPromise;
      expect(fs.readFileSync(await download.path(), 'utf8'), `export ${i + 1}`).toContain('SET "k" "v"');
    }

    await page.getByText('More...').click();
    await page.getByRole('link', { name: 'Import' }).click();
    await page.locator('#importData').fill('SET imported 1');
    await page.locator('#redisImportForm').getByRole('button', { name: 'Import' }).click();
    await expect(page.locator('#body')).toContainText('Inserted: 1');
    expect(await redis.get('imported')).toBe('1');
  });
});
