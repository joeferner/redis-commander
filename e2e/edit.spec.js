'use strict';

// edit values of each type, add, rename and delete keys

const { test, expect, treeNode, openApp } = require('./fixtures');

/** accept the next confirm() dialog (Playwright dismisses dialogs by default) */
function acceptNextDialog(page) {
  page.once('dialog', (dialog) => dialog.accept());
}

/** visible value cell of the value table */
function valueCell(page, text) {
  return page.locator('#itemData tbody td:visible', { hasText: text });
}

test.describe('edit values', () => {
  test('string: edit and save', async ({ page, redis }) => {
    await redis.set('str', 'old');
    await openApp(page);
    await treeNode(page, 'str').click();
    await page.locator('#stringValue').fill('new value');
    await page.locator('#editStringForm').getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => redis.get('str')).toBe('new value');
  });

  test('list: edit a value and add one', async ({ page, redis }) => {
    await redis.rpush('list', 'a', 'b');
    await openApp(page);
    await treeNode(page, 'list (2)').click();

    await valueCell(page, 'b').dblclick();
    const editModal = page.locator('#editListValueModal');
    await expect(editModal).toBeVisible();
    await editModal.locator('#listValue').fill('b2');
    await editModal.locator('#editListValueButton').click();
    await expect.poll(() => redis.lrange('list', 0, -1)).toEqual(['a', 'b2']);

    await page.getByRole('button', { name: 'Add New Value...' }).click();
    const addModal = page.locator('#addListValueModal');
    await addModal.locator('#typeRpush').check();
    await addModal.locator('#addListValue').fill('c');
    await addModal.locator('#saveValueButton').click();
    await expect.poll(() => redis.lrange('list', 0, -1)).toEqual(['a', 'b2', 'c']);
  });

  test('set: edit a member', async ({ page, redis }) => {
    await redis.sadd('set', 'm1');
    await openApp(page);
    await treeNode(page, 'set (1)').click();
    await valueCell(page, 'm1').dblclick();
    const modal = page.locator('#editSetMemberModal');
    await modal.locator('#setMember').fill('m2');
    await modal.locator('#editSetMemberButton').click();
    await expect.poll(() => redis.smembers('set')).toEqual(['m2']);
  });

  test('sorted set: change the score of a member', async ({ page, redis }) => {
    await redis.zadd('zset', 1, 'z1');
    await openApp(page);
    await treeNode(page, 'zset (1)').click();
    await valueCell(page, 'z1').dblclick();
    const modal = page.locator('#editZSetMemberModal');
    await modal.locator('#zSetScore').fill('2.5');
    await modal.locator('#editZSetValueButton').click();
    await expect.poll(() => redis.zscore('zset', 'z1')).toBe('2.5');
  });

  test('hash: edit a field', async ({ page, redis }) => {
    await redis.hset('hash', 'f1', 'v1');
    await openApp(page);
    await treeNode(page, 'hash').click();
    await valueCell(page, 'v1').dblclick();
    const modal = page.locator('#editHashFieldModal');
    await modal.locator('#hashFieldValue').fill('v2');
    await modal.locator('#editHashFieldButton').click();
    await expect.poll(() => redis.hget('hash', 'f1')).toBe('v2');
  });

  test('stream: add and delete an entry', async ({ page, redis }) => {
    await redis.xadd('stream', '1-0', 'f', 'v');
    await openApp(page);
    await treeNode(page, 'stream (1)').click();

    await page.getByRole('button', { name: 'Add New Entry...' }).click();
    const modal = page.locator('#addXSetMemberModal');
    await modal.locator('#addXSetField').fill('f2');
    await modal.locator('#addXSetValue').fill('v2');
    await modal.locator('#saveXMemberButton').click();
    await expect.poll(() => redis.xlen('stream')).toBe(2);

    await treeNode(page, 'stream (2)').click();
    acceptNextDialog(page);
    const row = page
      .locator('#itemData tbody tr')
      .filter({ has: page.getByRole('cell', { name: '1-0', exact: true }) });
    await row.locator('button.btn-remove').click();
    await expect
      .poll(async () => (await redis.call('XRANGE', 'stream', '-', '+')).map((e) => e[0]))
      .not.toContain('1-0');
  });
});

test.describe('keys', () => {
  test('add a string key from the server view', async ({ page, redis }) => {
    await openApp(page);
    await page.getByRole('treeitem', { name: /^local / }).click();
    await page.getByRole('button', { name: 'Add New Key...' }).click();
    const modal = page.locator('#addKeyModal');
    await expect(modal).toBeVisible();
    await modal.locator('#keyValue').fill('new:key');
    await modal.locator('#keyType').selectOption('string');
    await modal.locator('#newStringValue').fill('created');
    await modal.locator('#saveKeyButton').click();
    await expect.poll(() => redis.get('new:key')).toBe('created');
    await expect(treeNode(page, 'new:* (1)')).toBeVisible();
  });

  test('add a hash key', async ({ page, redis }) => {
    await openApp(page);
    await page.getByRole('treeitem', { name: /^local / }).click();
    await page.getByRole('button', { name: 'Add New Key...' }).click();
    const modal = page.locator('#addKeyModal');
    await modal.locator('#keyValue').fill('h');
    await modal.locator('#keyType').selectOption('hash');
    await modal.locator('#newFieldName').fill('field');
    await modal.locator('#newStringValue').fill('value');
    await modal.locator('#saveKeyButton').click();
    await expect.poll(() => redis.hgetall('h')).toEqual({ field: 'value' });
  });

  test('rename a key from the context menu', async ({ page, redis }) => {
    await redis.set('before', 'v');
    await openApp(page);
    await treeNode(page, 'before').click({ button: 'right' });
    await page.locator('.vakata-context').getByText('Rename Key').click();
    const modal = page.locator('#renameKeyModal');
    await modal.locator('#renamedKeyName').fill('after');
    await modal.locator('#renameKeyButton').click();
    await expect.poll(() => redis.get('after')).toBe('v');
    expect(await redis.exists('before')).toBe(0);
    await expect(treeNode(page, 'after')).toBeVisible();
  });

  test('delete a key', async ({ page, redis }) => {
    await redis.set('doomed', 'v');
    await redis.set('kept', 'v');
    await openApp(page);
    await treeNode(page, 'doomed').click();
    acceptNextDialog(page);
    await page.getByRole('button', { name: 'Delete Key' }).click();
    await expect.poll(() => redis.exists('doomed')).toBe(0);
    await expect(treeNode(page, 'doomed')).toHaveCount(0);
    expect(await redis.exists('kept')).toBe(1);
  });

  test('cancel deleting a key', async ({ page, redis }) => {
    await redis.set('kept', 'v');
    await openApp(page);
    await treeNode(page, 'kept').click();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Delete Key' }).click();
    await page.waitForTimeout(300);
    expect(await redis.exists('kept')).toBe(1);
  });
});
