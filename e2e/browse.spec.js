// load the page, browse the key tree, view a value of each type

import { test, expect, treeNode, openApp } from './fixtures.js';

test.describe('browse', () => {
  test.beforeEach(async ({ redis }) => {
    await redis.set('str', 'hello');
    await redis.rpush('list', 'a', 'b');
    await redis.sadd('set', 'm1', 'm2');
    await redis.zadd('zset', 1.5, 'z1');
    await redis.hset('hash', 'f1', 'v1');
    await redis.xadd('stream', '1-0', 'sf', 'sv');
    await redis.set('user:1', 'one');
    await redis.set('user:2', 'two');
  });

  test('shows the connection and its keys with type and size', async ({ page }) => {
    await openApp(page);
    for (const label of ['str', 'list (2)', 'set (2)', 'zset (1)', 'hash', 'stream (1)', 'user:* (2)']) {
      await expect(treeNode(page, label)).toBeVisible();
    }
    await expect(page.locator('#connectionsBar button.active')).toContainText('local');
  });

  test('opens a folder and shows the keys below it', async ({ page }) => {
    await openApp(page);
    await expect(treeNode(page, '1')).toHaveCount(0);
    await treeNode(page, 'user:* (2)').dblclick();
    await expect(treeNode(page, '1')).toBeVisible();
    await expect(treeNode(page, '2')).toBeVisible();

    await treeNode(page, '1').click();
    await expect(page.locator('#itemData')).toContainText('Key: user:1');
    await expect(page.locator('#stringValue')).toHaveValue('one');
  });

  test('refresh shows keys added meanwhile', async ({ page, redis }) => {
    await openApp(page);
    await redis.set('added', 'x');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(treeNode(page, 'added')).toBeVisible();
  });

  // visible cells of the value table (each value also has a hidden JSON tree cell)
  const cells = (page) => page.locator('#itemData tbody td:visible');
  const views = [
    ['str', 'string', async (page) => expect(page.locator('#stringValue')).toHaveValue('hello')],
    ['list (2)', 'List', async (page) => expect(cells(page)).toHaveText(['0', 'a', '1', 'b'])],
    ['set (2)', 'Set', async (page) => expect(cells(page)).toHaveText(['m1', 'm2'], { useInnerText: true })],
    ['zset (1)', 'Sorted Set', async (page) => expect(cells(page)).toContainText(['1.5', 'z1'])],
    ['hash', 'Hash', async (page) => expect(cells(page)).toHaveText(['f1', 'v1'])],
    ['stream (1)', 'Stream', async (page) => expect(cells(page)).toContainText(['1-0', 'sf', 'sv'])],
  ];
  for (const [label, type, checkValue] of views) {
    test(`shows the value of a ${type}`, async ({ page }) => {
      await openApp(page);
      await treeNode(page, label).click();
      await expect(page.locator('#itemData')).toContainText(`Type: ${type}`);
      await checkValue(page);
    });
  }

  test('shows the server info for the connection', async ({ page }) => {
    await openApp(page);
    await page.getByRole('treeitem', { name: /^local / }).click();
    await expect(page.locator('#body tbody tr', { hasText: 'Redis version' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  });

  test('shows key names with markup as text, does not run it', async ({ page, redis }) => {
    const top = '<img src=x onerror="globalThis.xssRan=true">';
    const nested = '<img src=y onerror="globalThis.xssRan=true">';
    await redis.set(top, 'x');
    await redis.set(`xss:${nested}`, 'x');

    await openApp(page);
    await expect(treeNode(page, top)).toBeVisible();
    await treeNode(page, 'xss:* (1)').dblclick();
    await expect(treeNode(page, nested)).toBeVisible();

    await expect(page.locator('#keyTree img')).toHaveCount(0);
    expect(await page.evaluate(() => globalThis.xssRan)).toBeUndefined();
  });
});
