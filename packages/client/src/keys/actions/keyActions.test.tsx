// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  AuthStatus,
  Connection,
  CreateKeyRequest,
  KeyInfo,
  KeyTreeNode,
  KeyTreePage,
  RenameKeyRequest,
  SetTtlRequest,
  StringValue,
} from '../../api/api.gen';
import type { CodeEditorProps } from '../../components/CodeEditor';
import { json, problem, renderApp, type FakeServer } from '../../test/renderApp';
import { TEST_UI_CONFIG } from '../../test/uiConfig';
import { EMPTY_NEW_KEY, parseTtl, toNewKeyValue, validateNewKey } from './newKey';

// CodeMirror needs a layout jsdom does not have: a text area stands in for it
vi.mock('../../components/CodeEditor', () => ({
  default: (props: CodeEditorProps) => <textarea aria-label={props.label} value={props.value} readOnly />,
}));

const connection: Connection = {
  id: 'c1',
  label: 'local',
  type: 'standalone',
  host: 'localhost',
  port: 6379,
  db: 0,
  tls: false,
  foldingChar: ':',
};

/** A server with a Redis of string keys (UTF-8 names), their key tree grouped by ":" and the key actions */
function redisServer(initial: Record<string, string>, readOnly = false) {
  const keys = new Map(Object.entries(initial).map(([key, value]) => [key, { value, ttl: -1 }]));
  const writes: unknown[] = [];
  const server: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
    const q = request.query;
    if (route === 'GET /api/v3/auth/status') {
      const status: AuthStatus = {
        signInRequired: false,
        ssoEnabled: false,
        passwordSignInEnabled: false,
        authenticated: false,
        sessionHeader: 'A',
      };
      return json(status);
    }
    if (route === 'GET /api/v3/config') return json({ ...TEST_UI_CONFIG, readOnly });
    if (route === 'GET /api/v3/connections') return json([connection]);
    if (route === 'GET /api/v3/keys/tree') {
      const prefix = q.get('prefix') ?? '';
      const nodes = new Map<string, KeyTreeNode>();
      for (const key of [...keys.keys()].sort()) {
        if (!key.startsWith(prefix) || key === prefix) continue;
        const rest = key.slice(prefix.length);
        const fold = rest.indexOf(':');
        const part = fold < 0 ? rest : rest.slice(0, fold + 1);
        const node = nodes.get(part) ?? { name: part, nameEncoding: 'utf8', folder: fold >= 0, count: 0 };
        if (node.folder) node.count++;
        else node.type = 'string';
        nodes.set(part, node);
      }
      const page: KeyTreePage = { nodes: [...nodes.values()], total: nodes.size };
      return json(page);
    }
    const key = q.get('key') ?? '';
    if (route === 'GET /api/v3/keys/info') {
      const entry = keys.get(key);
      if (!entry) return problem(404, 'No such key');
      const info: KeyInfo = { key, keyEncoding: 'utf8', type: 'string', ttl: entry.ttl };
      return json(info);
    }
    if (route === 'GET /api/v3/strings') {
      const entry = keys.get(key);
      if (!entry) return problem(404, 'No such key');
      const value: StringValue = { type: 'string', value: entry.value, valueEncoding: 'utf8' };
      return json(value);
    }
    if (request.method !== 'GET') writes.push({ route, body: request.body, query: Object.fromEntries(q) });
    if (route === 'POST /api/v3/keys') {
      const body = request.body as CreateKeyRequest;
      if (keys.has(body.key)) return problem(409, 'The key exists');
      keys.set(body.key, { value: body.value.type === 'string' ? body.value.value : '', ttl: body.ttl ?? -1 });
      const info: KeyInfo = { key: body.key, keyEncoding: 'utf8', type: body.value.type, ttl: body.ttl ?? -1 };
      return json(info, 201);
    }
    if (route === 'POST /api/v3/keys/rename') {
      const body = request.body as RenameKeyRequest;
      const entry = keys.get(body.key);
      if (!entry) return problem(404, 'No such key');
      if (keys.has(body.newKey) && !body.overwrite) return problem(409, 'The new name exists');
      keys.delete(body.key);
      keys.set(body.newKey, entry);
      return { status: 204 };
    }
    if (route === 'PUT /api/v3/keys/ttl') {
      const body = request.body as SetTtlRequest;
      const entry = keys.get(body.key);
      if (!entry) return problem(404, 'No such key');
      entry.ttl = body.ttl ?? -1;
      return { status: 204 };
    }
    if (route === 'DELETE /api/v3/keys') {
      if (!keys.delete(key)) return problem(404, 'No such key');
      return { status: 204 };
    }
    if (route === 'POST /api/v3/keys/delete-prefix') {
      const { prefix } = request.body as { prefix: string };
      const gone = [...keys.keys()].filter((name) => name.startsWith(prefix));
      for (const name of gone) keys.delete(name);
      return json({ deleted: gone.length });
    }
    return undefined;
  };
  return { server, keys, writes };
}

const tree = () => screen.findByRole('tree');
const item = async (name: string) =>
  within(await tree()).findByRole('treeitem', { name: new RegExp(`^${name.replace(/[:]/g, '\\$&')}\\b`) });
const details = () => screen.getByRole('main');

async function openMenu(user: UserEvent, name: string) {
  await user.pointer({ keys: '[MouseRight]', target: await item(name) });
  return screen.findByRole('menu');
}

describe('key actions', () => {
  it('adds a key with a TTL and selects it', async () => {
    const user = userEvent.setup();
    const { server, keys } = redisServer({ greeting: 'hello' });
    renderApp(server);
    await user.click(await screen.findByRole('button', { name: 'Add key' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add key' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'greeting');
    await user.type(within(dialog).getByRole('textbox', { name: 'Value' }), 'hi');
    await user.type(within(dialog).getByRole('textbox', { name: 'TTL in seconds' }), '60');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(await within(dialog).findByText('The key exists')).toBeDefined();

    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'farewell');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(keys.get('farewell')).toEqual({ value: 'hi', ttl: 60 });
    expect(await within(details()).findByRole('heading', { name: 'farewell' })).toBeDefined();
    expect(await item('farewell')).toBeDefined();
  });

  it('adds a key in a folder from its context menu', async () => {
    const user = userEvent.setup();
    const { server, keys } = redisServer({ 'user:1': 'a' });
    renderApp(server);
    const menu = await openMenu(user, 'user');
    await user.click(within(menu).getByRole('menuitem', { name: 'Add key here…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add key' });
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveProperty('value', 'user:');
    await user.type(name, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(keys.has('user:2')).toBe(true));
  });

  it('renames the selected key, asking before it replaces another', async () => {
    const user = userEvent.setup();
    const { server, keys } = redisServer({ a: '1', b: '2' });
    renderApp(server);
    await user.click(await item('a'));
    await user.click(await within(details()).findByRole('button', { name: 'Rename…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename key' });
    const name = within(dialog).getByRole('textbox', { name: 'New name' });
    await user.clear(name);
    await user.type(name, 'b');
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(await within(dialog).findByText('A key with this name exists')).toBeDefined();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Replace a key that has the new name' }));
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect([...keys]).toEqual([['b', { value: '1', ttl: -1 }]]);
    expect(await within(details()).findByRole('heading', { name: 'b' })).toBeDefined();
    expect(await within(details()).findByRole('textbox', { name: 'Value' })).toHaveProperty('value', '1');
  });

  it('sets and removes the time to live', async () => {
    const user = userEvent.setup();
    const { server, keys } = redisServer({ a: '1' });
    renderApp(server);
    await user.click(await item('a'));
    await user.click(await within(details()).findByRole('button', { name: 'TTL…' }));
    let dialog = await screen.findByRole('dialog', { name: 'Time to live' });
    expect(within(dialog).queryByRole('button', { name: 'Remove the expiry' })).toBeNull();
    await user.type(within(dialog).getByRole('textbox', { name: 'Expires in' }), '2');
    await user.click(within(dialog).getByRole('combobox', { name: 'Unit' }));
    await user.click(await screen.findByRole('option', { name: 'hours' }));
    await user.click(within(dialog).getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(keys.get('a')?.ttl).toBe(7200);
    expect(await within(details()).findByText('TTL 2 h')).toBeDefined();

    await user.click(within(details()).getByRole('button', { name: 'TTL…' }));
    dialog = await screen.findByRole('dialog', { name: 'Time to live' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove the expiry' }));
    await waitFor(() => expect(keys.get('a')?.ttl).toBe(-1));
  });

  it('deletes the selected key and clears the selection', async () => {
    const user = userEvent.setup();
    const { server, keys } = redisServer({ a: '1', b: '2' });
    renderApp(server);
    await user.click(await item('a'));
    await user.click(await within(details()).findByRole('button', { name: 'Delete…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete key' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect([...keys.keys()]).toEqual(['b']);
    expect(await screen.findByText('Select a key in the tree to see its value.')).toBeDefined();
    await waitFor(() => expect(within(screen.getByRole('tree')).queryByRole('treeitem', { name: /^a\b/ })).toBeNull());
  });

  it('deletes a folder and tells how many keys went', async () => {
    const user = userEvent.setup();
    const { server, keys } = redisServer({ 'user:1': 'a', 'user:2': 'b', other: 'c' });
    renderApp(server);
    const menu = await openMenu(user, 'user');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete folder…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete folder' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete all' }));
    expect(await within(dialog).findByText('2 keys were deleted.')).toBeDefined();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect([...keys.keys()]).toEqual(['other']);
  });

  it('offers no key actions in read-only mode', async () => {
    const user = userEvent.setup();
    const { server } = redisServer({ a: '1' }, true);
    renderApp(server);
    await user.click(await item('a'));
    await within(details()).findByRole('heading', { name: 'a' });
    expect(screen.queryByRole('button', { name: 'Add key' })).toBeNull();
    expect(within(details()).queryByRole('button', { name: 'Rename…' })).toBeNull();
    const menu = await openMenu(user, 'a');
    expect(within(menu).queryByRole('menuitem', { name: 'Delete…' })).toBeNull();
  });
});

describe('newKey', () => {
  it('checks the form by type', () => {
    expect(validateNewKey(EMPTY_NEW_KEY)).toEqual({ name: 'The key needs a name' });
    const hash = { ...EMPTY_NEW_KEY, name: 'h', type: 'hash' as const };
    expect(validateNewKey(hash)).toEqual({ field: 'The field needs a name' });
    expect(validateNewKey({ ...EMPTY_NEW_KEY, name: 'z', type: 'zset', score: 'x' })).toEqual({ score: 'Not a score' });
    expect(validateNewKey({ ...EMPTY_NEW_KEY, name: 's', type: 'stream', field: 'f', id: '1-' })).toEqual({
      id: 'Not an entry ID',
    });
    expect(validateNewKey({ ...EMPTY_NEW_KEY, name: 'j', type: 'ReJSON-RL', value: '{' })).toEqual({
      value: 'Not valid JSON',
    });
    expect(validateNewKey({ ...EMPTY_NEW_KEY, name: 't', ttl: '0' })).toEqual({ ttl: 'Whole seconds, 1 or more' });
  });

  it('makes the value of the request', () => {
    const form = { ...EMPTY_NEW_KEY, name: 'k', value: 'v', field: 'f', score: ' 2.5 ', id: ' * ' };
    expect(toNewKeyValue({ ...form, type: 'zset' })).toEqual({
      type: 'zset',
      members: [{ member: 'v', score: '2.5' }],
    });
    expect(toNewKeyValue({ ...form, type: 'stream' })).toEqual({
      type: 'stream',
      id: '*',
      fields: [{ name: 'f', value: 'v' }],
    });
    expect(toNewKeyValue({ ...form, type: 'ReJSON-RL', value: '{"a":[1]}' })).toEqual({
      type: 'ReJSON-RL',
      value: { a: [1] },
    });
  });

  it('takes whole seconds as TTL', () => {
    expect(parseTtl(' 30 ')).toBe(30);
    expect(parseTtl('1.5')).toBeUndefined();
    expect(parseTtl('-1')).toBeUndefined();
  });
});
