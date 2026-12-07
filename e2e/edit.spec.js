// edit values of each type, add, rename and delete keys

import { test, expect, treeNode, openApp, details } from './fixtures.js';

/** the dialog with the title */
function dialog(page, title) {
  return page.getByRole('dialog', { name: title });
}

/** replaces the text of the editor (CodeMirror) */
async function fillEditor(editor, text) {
  await editor.click();
  await editor.press('ControlOrMeta+a');
  await editor.pressSequentially(text);
}

test.describe('edit values', () => {
  test('string: edit and save', async ({ page, redis }) => {
    await redis.set('str', 'old');
    await openApp(page);
    await treeNode(page, 'str').click();
    await fillEditor(details(page).getByRole('textbox', { name: 'Value' }), 'new value');
    await details(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.get('str')).toBe('new value');
  });

  test('list: edit a value and add one', async ({ page, redis }) => {
    await redis.rpush('list', 'a', 'b');
    await openApp(page);
    await treeNode(page, 'list').click();

    await details(page).getByRole('row', { name: 'Element 1' }).click();
    const edit = dialog(page, 'Element 1');
    await fillEditor(edit.getByRole('textbox', { name: 'Value' }), 'b2');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.lrange('list', 0, -1)).toEqual(['a', 'b2']);

    await details(page).getByRole('button', { name: 'Add element' }).click();
    const add = dialog(page, 'Add element');
    await add.getByText('At the tail').click();
    await fillEditor(add.getByRole('textbox', { name: 'Value' }), 'c');
    await add.getByRole('button', { name: 'Add' }).click();
    await expect.poll(() => redis.lrange('list', 0, -1)).toEqual(['a', 'b2', 'c']);
  });

  test('set: edit a member', async ({ page, redis }) => {
    await redis.sadd('set', 'm1');
    await openApp(page);
    await treeNode(page, 'set').click();
    await details(page).getByRole('row', { name: 'm1' }).click();
    const edit = dialog(page, 'Member');
    await fillEditor(edit.getByRole('textbox', { name: 'Value' }), 'm2');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.smembers('set')).toEqual(['m2']);
  });

  test('sorted set: change the score of a member', async ({ page, redis }) => {
    await redis.zadd('zset', 1, 'z1');
    await openApp(page);
    await treeNode(page, 'zset').click();
    await details(page).getByRole('row', { name: 'z1, score 1' }).click();
    const edit = dialog(page, 'Member');
    await edit.getByRole('textbox', { name: 'Score' }).fill('2.5');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.zscore('zset', 'z1')).toBe('2.5');
  });

  test('hash: edit a field', async ({ page, redis }) => {
    await redis.hset('hash', 'f1', 'v1');
    await openApp(page);
    await treeNode(page, 'hash').click();
    await details(page).getByRole('row', { name: 'f1: v1' }).click();
    const edit = dialog(page, 'Field');
    await fillEditor(edit.getByRole('textbox', { name: 'Value' }), 'v2');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.hget('hash', 'f1')).toBe('v2');
  });

  test('stream: add and delete an entry', async ({ page, redis }) => {
    await redis.xadd('stream', '1-0', 'f', 'v');
    await openApp(page);
    await treeNode(page, 'stream').click();

    await details(page).getByRole('button', { name: 'Add entry' }).click();
    const add = dialog(page, 'Add entry');
    await add.getByRole('textbox', { name: 'Name 1' }).fill('f2');
    await add.getByRole('textbox', { name: 'Value 1' }).fill('v2');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => redis.xlen('stream')).toBe(2);

    await details(page).getByRole('row', { name: '1-0: f=v' }).click();
    const entry = dialog(page, 'Entry 1-0');
    await entry.getByRole('button', { name: 'Delete' }).click();
    await entry.getByRole('button', { name: 'Yes, delete' }).click();
    await expect
      .poll(async () => (await redis.call('XRANGE', 'stream', '-', '+')).map((e) => e[0]))
      .not.toContain('1-0');
  });
});

test.describe('keys', () => {
  /** opens "Add key" and chooses the name and type */
  async function addKey(page, name, type) {
    await page.getByRole('button', { name: 'Add key' }).click();
    const add = dialog(page, 'Add key');
    await add.getByRole('textbox', { name: 'Name' }).fill(name);
    await add.getByRole('combobox', { name: 'Type' }).click();
    await page.getByRole('option', { name: type, exact: true }).click();
    return add;
  }

  test('add a string key', async ({ page, redis }) => {
    await openApp(page);
    const add = await addKey(page, 'new:key', 'String');
    await add.getByRole('textbox', { name: 'Value' }).fill('created');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => redis.get('new:key')).toBe('created');
    // the new key is selected, its folder opened
    await expect(details(page).getByRole('heading', { level: 2 })).toHaveText('new:key');
    await expect(treeNode(page, 'new')).toBeVisible();
  });

  test('add a hash key', async ({ page, redis }) => {
    await openApp(page);
    const add = await addKey(page, 'h', 'Hash');
    await add.getByRole('textbox', { name: 'First field' }).fill('field');
    await add.getByRole('textbox', { name: 'Value' }).fill('value');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => redis.hgetall('h')).toEqual({ field: 'value' });
  });

  test('rename a key from the context menu', async ({ page, redis }) => {
    await redis.set('before', 'v');
    await openApp(page);
    await treeNode(page, 'before').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    const rename = dialog(page, 'Rename key');
    await rename.getByRole('textbox', { name: 'New name' }).fill('after');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await expect.poll(() => redis.get('after')).toBe('v');
    expect(await redis.exists('before')).toBe(0);
    await expect(treeNode(page, 'after')).toBeVisible();
  });

  test('delete a key', async ({ page, redis }) => {
    await redis.set('doomed', 'v');
    await redis.set('kept', 'v');
    await openApp(page);
    await treeNode(page, 'doomed').click();
    await details(page).getByRole('button', { name: 'Delete…' }).click();
    await dialog(page, 'Delete key').getByRole('button', { name: 'Delete' }).click();
    await expect.poll(() => redis.exists('doomed')).toBe(0);
    await expect(treeNode(page, 'doomed')).toHaveCount(0);
    expect(await redis.exists('kept')).toBe(1);
  });

  test('cancel deleting a key', async ({ page, redis }) => {
    await redis.set('kept', 'v');
    await openApp(page);
    await treeNode(page, 'kept').click();
    await details(page).getByRole('button', { name: 'Delete…' }).click();
    await dialog(page, 'Delete key').getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page, 'Delete key')).toHaveCount(0);
    expect(await redis.exists('kept')).toBe(1);
    await expect(treeNode(page, 'kept')).toBeVisible();
  });
});
