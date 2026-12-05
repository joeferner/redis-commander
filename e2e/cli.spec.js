'use strict';

// web CLI at the bottom of the page: run commands, autocomplete commands and key names

const { test, expect, openApp } = require('./fixtures');

test.describe('CLI', () => {
  const input = (page) => page.locator('#_readline_input');
  const output = (page) => page.locator('#commandLineOutput');

  async function run(page, cmd) {
    await input(page).fill(cmd);
    await input(page).press('Enter');
  }

  test('runs a command and shows the result', async ({ page, redis }) => {
    await redis.set('greeting', 'hello');
    await openApp(page);
    await run(page, 'GET greeting');
    await expect(output(page)).toContainText('GET greeting');
    await expect(output(page)).toContainText('"hello"');
  });

  test('runs a write command', async ({ page, redis }) => {
    await openApp(page);
    await run(page, 'SET written "a b"');
    await expect(output(page)).toContainText('OK');
    expect(await redis.get('written')).toBe('a b');
  });

  test('shows Redis errors', async ({ page, redis }) => {
    await redis.set('str', 'v');
    await openApp(page);
    await run(page, 'LPUSH str x');
    await expect(output(page)).toContainText('WRONGTYPE');
  });

  test('autocompletes command names', async ({ page }) => {
    await openApp(page);
    await input(page).fill('ZAD');
    await input(page).press('Tab');
    await expect(input(page)).toHaveValue('ZADD ');
  });

  test('suggests key names', async ({ page, redis }) => {
    await redis.set('str', 'v');
    await redis.set('stream:1', 'v');
    await redis.set('other', 'v');
    await openApp(page);
    await input(page).fill('GET st');
    await input(page).press('Tab');
    const popup = page.locator('#_readline_autocomplete');
    await expect(popup).toBeVisible();
    await expect(popup.locator('div')).toHaveText(['str', 'stream:']);
  });

  test('recalls the previous command with arrow up', async ({ page }) => {
    await openApp(page);
    await run(page, 'PING');
    await expect(output(page)).toContainText('PONG');
    await input(page).press('ArrowUp');
    await expect(input(page)).toHaveValue('PING');
  });
});
