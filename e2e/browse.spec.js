// load the page, browse the key tree, view a value of each type

import { test, expect, treeNode, openApp, details } from './fixtures.js';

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
    const nodes = [
      ['str', 'string'],
      ['list', 'list'],
      ['set', 'set'],
      ['zset', 'zset'],
      ['hash', 'hash'],
      ['stream', 'stream'],
      ['user', '2 keys'],
    ];
    for (const [name, description] of nodes) {
      await expect(treeNode(page, name)).toHaveAccessibleDescription(description);
    }
    await expect(treeNode(page, 'list')).toContainText('list · 2');
    await expect(treeNode(page, 'user')).toContainText('2');
  });

  test('opens a folder and shows the keys below it', async ({ page }) => {
    await openApp(page);
    await expect(treeNode(page, '1')).toHaveCount(0);
    await treeNode(page, 'user').click();
    await expect(treeNode(page, 'user')).toHaveAttribute('aria-expanded', 'true');
    await expect(treeNode(page, '1')).toBeVisible();
    await expect(treeNode(page, '2')).toBeVisible();

    await treeNode(page, '1').click();
    await expect(details(page).getByRole('heading', { level: 2 })).toHaveText('user:1');
    await expect(details(page).getByRole('textbox', { name: 'Value' })).toHaveText('one');
  });

  test('refresh shows keys added meanwhile', async ({ page, redis }) => {
    await openApp(page);
    await redis.set('added', 'x');
    await page.getByRole('navigation').getByRole('button', { name: 'Refresh' }).click();
    await expect(treeNode(page, 'added')).toBeVisible();
  });

  const views = [
    ['str', 'string', async (main) => expect(main.getByRole('textbox', { name: 'Value' })).toHaveText('hello')],
    [
      'list',
      'list',
      async (main) =>
        expect(main.getByRole('table', { name: 'Elements of the list' }).getByRole('cell')).toHaveText([
          '0',
          'a',
          '1',
          'b',
        ]),
    ],
    [
      'set',
      'set',
      async (main) =>
        expect(main.getByRole('table', { name: 'Members of the set' }).getByRole('cell')).toHaveText(['m1', 'm2']),
    ],
    [
      'zset',
      'zset',
      async (main) =>
        expect(main.getByRole('table', { name: 'Members of the sorted set' }).getByRole('cell')).toHaveText([
          '1.5',
          'z1',
        ]),
    ],
    [
      'hash',
      'hash',
      async (main) =>
        expect(main.getByRole('table', { name: 'Fields of the hash' }).getByRole('cell')).toHaveText(['f1', 'v1']),
    ],
    [
      'stream',
      'stream',
      async (main) =>
        expect(main.getByRole('table', { name: 'Entries of the stream' }).getByRole('cell')).toHaveText([
          '1-0',
          'sf=sv',
        ]),
    ],
  ];
  for (const [name, type, checkValue] of views) {
    test(`shows the value of a ${type}`, async ({ page }) => {
      await openApp(page);
      await treeNode(page, name).click();
      await expect(details(page).getByRole('heading', { level: 2 })).toHaveText(name);
      await expect(details(page).getByText(type, { exact: true }).first()).toBeVisible();
      await checkValue(details(page));
    });
  }

  test('shows the server info for the connection', async ({ page }) => {
    await openApp(page);
    // without a selected key
    const summary = details(page).getByRole('region', { name: 'Summary' });
    await expect(summary).toContainText('Version');
    await expect(details(page).getByRole('button', { name: /^Server/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove' })).toBeVisible();

    // back from a key
    await treeNode(page, 'str').click();
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Server info' }).click();
    await expect(summary).toContainText('Version');
  });
});
