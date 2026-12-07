// sign-in with http auth enabled, then use the UI with the session tokens

import fs from 'fs';
import { test, expect, treeNode, keyTree, details } from './fixtures.js';

const USER = 'admin';
const PASSWORD = 'secret';

test.use({ appArgs: ['--http-auth-username', USER, '--http-auth-password', PASSWORD] });

test.describe('sign-in', () => {
  async function signIn(page, password = PASSWORD) {
    await page.getByRole('textbox', { name: 'Username' }).fill(USER);
    await page.getByRole('textbox', { name: 'Password' }).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }

  test('asks for credentials before showing the keys', async ({ page, redis }) => {
    await redis.set('secret-key', 'v');
    await page.goto('./ui/');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(treeNode(page, 'secret-key')).toHaveCount(0);
  });

  test('refuses a wrong password', async ({ page }) => {
    await page.goto('./ui/');
    await signIn(page, 'wrong');
    await expect(page.getByRole('alert')).toHaveText('Wrong username or password');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('shows the keys after sign-in, values can be viewed and edited', async ({ page, redis }) => {
    await redis.set('str', 'old');
    await page.goto('./ui/');
    await signIn(page);
    await expect(keyTree(page)).toBeVisible();

    await treeNode(page, 'str').click();
    const editor = details(page).getByRole('textbox', { name: 'Value' });
    await expect(editor).toHaveText('old');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.pressSequentially('new');
    await details(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.get('str')).toBe('new');

    // the session stays after a reload; sign out ends it
    await page.reload();
    await expect(keyTree(page)).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('export and import work with the single use query tokens', async ({ page, redis }) => {
    await redis.set('k', 'v');
    await page.goto('./ui/');
    await signIn(page);
    await expect(treeNode(page, 'k')).toBeVisible();

    for (let i = 0; i < 2; i++) {
      // each export gets a new single use token
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Export…' }).click();
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('dialog', { name: 'Export keys' }).getByRole('button', { name: 'Download' }).click();
      const download = await downloadPromise;
      expect(fs.readFileSync(await download.path(), 'utf8'), `export ${i + 1}`).toContain('SET "k" "v"');
    }

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Import…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import keys' });
    await dialog.getByText('Text', { exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Commands' }).fill('SET imported 1');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(dialog).toContainText('1 command ran.');
    expect(await redis.get('imported')).toBe('1');
  });
});
