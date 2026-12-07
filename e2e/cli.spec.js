// CLI at the bottom of the page: run commands, complete command and key names, history

import { test, expect, openApp } from './fixtures.js';

/** opens the CLI from its bar at the bottom */
async function openCli(page) {
  await page.getByRole('button', { name: /^CLI/ }).click();
  await expect(input(page)).toBeFocused();
}

const input = (page) => page.getByRole('textbox', { name: 'Command' });
const output = (page) => page.getByRole('log', { name: 'CLI output' });

async function run(page, cmd) {
  await input(page).fill(cmd);
  await input(page).press('Enter');
}

test.describe('CLI', () => {
  test('runs a command and shows the result', async ({ page, redis }) => {
    await redis.set('greeting', 'hello');
    await openApp(page);
    await openCli(page);
    await run(page, 'GET greeting');
    await expect(output(page)).toContainText('GET greeting');
    await expect(output(page)).toContainText('"hello"');
  });

  test('runs a write command', async ({ page, redis }) => {
    await openApp(page);
    await openCli(page);
    await run(page, 'SET written "a b"');
    await expect(output(page)).toContainText('OK');
    expect(await redis.get('written')).toBe('a b');
  });

  test('shows Redis errors', async ({ page, redis }) => {
    await redis.set('str', 'v');
    await openApp(page);
    await openCli(page);
    await run(page, 'LPUSH str x');
    await expect(output(page)).toContainText('WRONGTYPE');
  });

  test('autocompletes command names', async ({ page }) => {
    await openApp(page);
    await openCli(page);
    await input(page).fill('ZAD');
    await input(page).press('Tab');
    await expect(input(page)).toHaveValue('ZADD ');
  });

  test('suggests key names', async ({ page, redis }) => {
    await redis.set('str', 'v');
    await redis.set('stream:1', 'v');
    await redis.set('other', 'v');
    await openApp(page);
    await openCli(page);
    await input(page).pressSequentially('GET st');
    const keys = page.getByRole('listbox', { name: 'Keys' });
    await expect(keys.getByRole('option')).toHaveText(['str', 'stream:1']);
    await input(page).pressSequentially('re');
    await input(page).press('Tab');
    await expect(input(page)).toHaveValue('GET stream:1 ');
  });

  test('recalls the previous command with arrow up', async ({ page }) => {
    await openApp(page);
    await openCli(page);
    await run(page, 'PING');
    await expect(output(page)).toContainText('PONG');
    await input(page).press('ArrowUp');
    await expect(input(page)).toHaveValue('PING');
  });
});
