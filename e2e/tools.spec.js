'use strict';

// export and import from the "More..." menu

const fs = require('fs');
const { test, expect, openApp } = require('./fixtures');

async function openTool(page, name) {
  await page.getByRole('button', { name: 'More...' }).or(page.getByText('More...')).first().click();
  await page.getByRole('link', { name }).click();
}

test.describe('tools', () => {
  test('export downloads the keys as redis commands', async ({ page, redis }) => {
    await redis.set('exp:1', 'a');
    await redis.rpush('exp:list', 'x', 'y');
    await redis.set('other', 'b');
    await openApp(page);
    await openTool(page, 'Export');
    const form = page.locator('#redisExportForm');
    await form.locator('#exportKeyPrefix').fill('exp:');

    // the export opens a new window, its download is reported on the page that opened it
    const downloadPromise = page.waitForEvent('download');
    await form.getByRole('button', { name: 'Export' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^db\.\d+\.redis$/);
    const lines = fs
      .readFileSync(await download.path(), 'utf8')
      .trim()
      .split('\n')
      .sort();
    expect(lines).toEqual(['RPUSH "exp:list" "x"', 'RPUSH "exp:list" "y"', 'SET "exp:1" "a"']);
  });

  test('import runs the commands and shows the result', async ({ page, redis }) => {
    await openApp(page);
    await openTool(page, 'Import');
    const form = page.locator('#redisImportForm');
    await form.locator('#importData').fill('SET imp:1 "a b"\nRPUSH imp:list x y');
    await form.getByRole('button', { name: 'Import' }).click();
    await expect(page.locator('#body')).toContainText('Inserted: 2');
    await expect(page.locator('#body')).toContainText('Success');
    expect(await redis.get('imp:1')).toBe('a b');
    expect(await redis.lrange('imp:list', 0, -1)).toEqual(['x', 'y']);
  });

  test('import shows errors', async ({ page }) => {
    await openApp(page);
    await openTool(page, 'Import');
    const form = page.locator('#redisImportForm');
    await form.locator('#importData').fill('SET ok 1\nDEL ok');
    await form.getByRole('button', { name: 'Import' }).click();
    await expect(page.locator('#body')).toContainText('Inserted: 1');
    await expect(page.locator('#body')).toContainText('Errors: 1');
  });
});
