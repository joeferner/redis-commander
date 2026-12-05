'use strict';

// read-only mode hides everything that changes data

const { test, expect, treeNode, openApp } = require('./fixtures');

test.use({ appArgs: ['--read-only'] });

test.describe('read-only mode', () => {
  test('hides add, edit, delete and import', async ({ page, redis }) => {
    await redis.set('str', 'v');
    await redis.rpush('list', 'a');
    await openApp(page);

    await page.getByRole('treeitem', { name: /^local / }).click();
    await expect(page.locator('#body tbody tr').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add New Key...' })).toHaveCount(0);

    await treeNode(page, 'str').click();
    await expect(page.locator('#itemData')).toContainText('Type: string');
    await expect(page.getByRole('button', { name: 'Delete Key' })).toHaveCount(0);
    await expect(page.locator('#editStringForm').getByRole('button', { name: 'Save' })).toHaveCount(0);

    await treeNode(page, 'list (1)').click();
    await expect(page.locator('#itemData')).toContainText('Type: List');
    await expect(page.getByRole('button', { name: 'Add New Value...' })).toHaveCount(0);
    await page.locator('#itemData tbody td:visible', { hasText: 'a' }).dblclick();
    await expect(page.locator('#editListValueModal')).toHaveCount(0);

    await page.getByText('More...').click();
    await expect(page.getByRole('link', { name: 'Export' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Import' })).toHaveCount(0);
  });

  test('the CLI refuses write commands', async ({ page, redis }) => {
    await openApp(page);
    await page.locator('#_readline_input').fill('SET k v');
    await page.locator('#_readline_input').press('Enter');
    await expect(page.locator('#commandLineOutput')).toContainText('Command not read-only');
    expect(await redis.exists('k')).toBe(0);
  });
});
