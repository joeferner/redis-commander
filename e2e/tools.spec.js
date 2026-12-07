// export and import from the "More actions" menu of the key tree

import fs from 'fs';
import { test, expect, treeNode, openApp } from './fixtures.js';

async function openTool(page, name) {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name }).click();
}

test.describe('tools', () => {
  test('export downloads the keys as redis commands', async ({ page, redis }) => {
    await redis.set('exp:1', 'a');
    await redis.rpush('exp:list', 'x', 'y');
    await redis.set('other', 'b');
    await openApp(page);
    await openTool(page, 'Export…');
    const dialog = page.getByRole('dialog', { name: 'Export keys' });
    await dialog.getByRole('textbox', { name: 'Keys starting with' }).fill('exp:');

    const downloadPromise = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^db\.\d+\.redis$/);
    const lines = fs
      .readFileSync(await download.path(), 'utf8')
      .trim()
      .split('\n')
      .sort();
    expect(lines).toEqual(['RPUSH "exp:list" "x"', 'RPUSH "exp:list" "y"', 'SET "exp:1" "a"']);
  });

  test('export of a folder from its context menu', async ({ page, redis }) => {
    await redis.set('exp:1', 'a');
    await redis.set('other', 'b');
    await openApp(page);
    await treeNode(page, 'exp').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Export folder…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export keys' });
    await expect(dialog.getByRole('textbox', { name: 'Keys starting with' })).toHaveValue('exp:');
    const downloadPromise = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download' }).click();
    expect(fs.readFileSync(await (await downloadPromise).path(), 'utf8')).toBe('SET "exp:1" "a"\n');
  });

  test('import runs the commands of a file and shows the result', async ({ page, redis }) => {
    await openApp(page);
    await openTool(page, 'Import…');
    const dialog = page.getByRole('dialog', { name: 'Import keys' });
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'db.redis',
      mimeType: 'text/plain',
      buffer: Buffer.from('SET imp:1 "a b"\nRPUSH imp:list x y\n'),
    });
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(dialog).toContainText('2 commands ran.');
    expect(await redis.get('imp:1')).toBe('a b');
    expect(await redis.lrange('imp:list', 0, -1)).toEqual(['x', 'y']);
    // the tree shows the imported keys
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(treeNode(page, 'imp')).toBeVisible();
  });

  test('import of pasted commands shows errors', async ({ page }) => {
    await openApp(page);
    await openTool(page, 'Import…');
    const dialog = page.getByRole('dialog', { name: 'Import keys' });
    await dialog.getByText('Text', { exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Commands' }).fill('SET ok 1\nDEL ok');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(dialog).toContainText('1 command ran, 1 failed.');
    await expect(dialog).toContainText('line 2');
  });
});
