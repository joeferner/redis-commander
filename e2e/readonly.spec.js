// read-only mode hides everything that changes data

import { test, expect, treeNode, openApp, details } from './fixtures.js';

test.use({ appArgs: ['--read-only'] });

test.describe('read-only mode', () => {
  test('hides add, edit, delete and import', async ({ page, redis }) => {
    await redis.set('str', 'v');
    await redis.rpush('list', 'a');
    await openApp(page);

    await expect(page.getByText('Read-only')).toBeVisible();
    await expect(details(page).getByRole('region', { name: 'Summary' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add key' })).toHaveCount(0);

    await treeNode(page, 'str').click();
    await expect(details(page).getByRole('heading', { level: 2 })).toHaveText('str');
    await expect(details(page).getByRole('textbox', { name: 'Value' })).toHaveText('v');
    await expect(details(page).getByRole('textbox', { name: 'Value' })).toHaveAttribute('contenteditable', 'false');
    await expect(details(page).getByRole('button', { name: 'Delete…' })).toHaveCount(0);
    await expect(details(page).getByRole('button', { name: 'Rename…' })).toHaveCount(0);
    await expect(details(page).getByRole('button', { name: 'Save' })).toHaveCount(0);

    await treeNode(page, 'list').click();
    await expect(details(page).getByRole('table', { name: 'Elements of the list' })).toBeVisible();
    await expect(details(page).getByRole('button', { name: 'Add element' })).toHaveCount(0);
    // an element is shown, not edited
    await details(page).getByRole('row', { name: 'Element 0' }).click();
    const element = page.getByRole('dialog', { name: 'Element 0' });
    await expect(element.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(element.getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await element.getByRole('button', { name: 'Close' }).click();

    // the context menu only reads
    await treeNode(page, 'str').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Copy name' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Rename…' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Export…' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Import…' })).toHaveCount(0);
  });

  test('the CLI refuses write commands', async ({ page, redis }) => {
    await openApp(page);
    await page.getByRole('button', { name: /^CLI/ }).click();
    const input = page.getByRole('textbox', { name: 'Command' });
    await input.fill('SET k v');
    await input.press('Enter');
    await expect(page.getByRole('log', { name: 'CLI output' })).toContainText('Command not read-only');
    expect(await redis.exists('k')).toBe(0);
  });
});
