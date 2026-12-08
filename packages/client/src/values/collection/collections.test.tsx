// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { KeyInfo, ListValue, SetValue, UiConfig, ZSetValue } from '../../api/api.gen';
import type { CodeEditorProps } from '../../components/CodeEditor';
import { UiConfigContext } from '../../shell/UiConfigContext';
import { json, problem, renderWithServer, type FakeRequest, type FakeServer } from '../../test/renderApp';
import { KeyDetails } from '../KeyDetails';

// CodeMirror needs a layout jsdom does not have: a text area stands in for it
vi.mock('../../components/CodeEditor', () => ({
  default: (props: CodeEditorProps) => (
    <textarea
      aria-label={props.label}
      value={props.value}
      readOnly={props.readOnly}
      onChange={(event) => props.onChange?.(event.target.value)}
    />
  ),
}));

const config: UiConfig = {
  sidebarWidth: 250,
  locked: false,
  cliHeight: 320,
  cliOpen: false,
  foldingChar: ':',
  jsonViewAsDefault: [],
  binaryAsHex: true,
  maxHashFieldSize: 0,
  readOnly: false,
  defaultSentinelGroup: 'mymaster',
  flushOnImport: false,
};

const binaryMember = btoa('\xff\x01');

/** A server with a list "queue" (250 elements), a set "tags" and a sorted set "scores"; it records the writes */
function collectionServer() {
  // element 3 is a JSON document
  const list = Array.from({ length: 250 }, (_, index) => (index === 3 ? '{"a":[1,2]}' : `item ${index}`));
  const writes: { route: string; body: unknown; query: Record<string, string> }[] = [];
  const record = (request: FakeRequest) =>
    writes.push({
      route: `${request.method} ${request.path}`,
      body: request.body,
      query: Object.fromEntries(request.query),
    });
  const server: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
    const q = request.query;
    const key = q.get('key');
    if (route === 'GET /api/v3/keys/info') {
      const types: Record<string, string> = { queue: 'list', tags: 'set', scores: 'zset' };
      const type = types[key ?? ''];
      if (!type) return problem(404, 'No such key');
      const info: KeyInfo = { key: key ?? '', keyEncoding: 'utf8', type, ttl: -1 };
      return json(info);
    }
    if (route === 'GET /api/v3/lists') {
      const start = Number(q.get('start') ?? 0);
      const count = Number(q.get('count') ?? 100);
      const page: ListValue = {
        type: 'list',
        start,
        items: list.slice(start, start + count).map((value) => ({ value, valueEncoding: 'utf8' })),
        length: list.length,
      };
      return json(page);
    }
    if (route === 'GET /api/v3/sets') {
      // three SSCAN steps: one empty, and "b" twice
      const steps: Record<string, SetValue> = {
        '0': { type: 'set', cursor: '7', members: member('a', 'b'), length: 4 },
        '7': { type: 'set', cursor: '9', members: [], length: 4 },
        '9': {
          type: 'set',
          cursor: '0',
          members: [...member('b', 'c'), { member: binaryMember, memberEncoding: 'base64' }],
          length: 4,
        },
      };
      return json(steps[q.get('cursor') ?? '0']);
    }
    if (route === 'GET /api/v3/zsets') {
      const page: ZSetValue = {
        type: 'zset',
        start: 0,
        members: [
          { member: 'alice', memberEncoding: 'utf8', score: '10' },
          { member: binaryMember, memberEncoding: 'base64', score: '-inf' },
        ],
        length: 2,
      };
      return json(page);
    }
    if (request.method !== 'GET') {
      record(request);
      return { status: request.method === 'POST' ? 201 : 204 };
    }
    return undefined;
  };
  return { server, writes };
}

function member(...names: string[]) {
  return names.map((name) => ({ member: name, memberEncoding: 'utf8' as const }));
}

function renderKey(server: FakeServer, key: string, changes: Partial<UiConfig> = {}) {
  return renderWithServer(
    <UiConfigContext value={{ ...config, ...changes }}>
      <KeyDetails connectionId="c1" name={{ key, keyEncoding: 'utf8' }} />
    </UiConfigContext>,
    server,
  );
}

const ref = { connectionId: 'c1', key: '', keyEncoding: 'utf8' };

describe('list', () => {
  it('opens a JSON element as tree if ui.jsonViewAsDefault names lists, else as text', async () => {
    const user = userEvent.setup();
    const { server } = collectionServer();
    const view = renderKey(server, 'queue', { jsonViewAsDefault: ['list'] });
    await user.click(await screen.findByRole('row', { name: 'Element 3' }));
    let dialog = await screen.findByRole('dialog', { name: 'Element 3' });
    expect(within(dialog).getByRole('tree', { name: 'Value as JSON' }).textContent).toBe('{a:[1,2]}');
    // as text it can be changed; the tree shows the changed text
    await user.click(within(dialog).getByText('Text'));
    const value = await within(dialog).findByRole('textbox', { name: 'Value' });
    await user.clear(value);
    await user.type(value, '[[7]');
    await user.click(within(dialog).getByText('JSON'));
    expect(within(dialog).getByRole('tree', { name: 'Value as JSON' }).textContent).toContain('7');
    view.unmount();

    renderKey(server, 'queue', { jsonViewAsDefault: ['string'] });
    await user.click(await screen.findByRole('row', { name: 'Element 3' }));
    dialog = await screen.findByRole('dialog', { name: 'Element 3' });
    expect(await within(dialog).findByRole('textbox', { name: 'Value' })).toHaveProperty('value', '{"a":[1,2]}');
    // a text element shows no JSON
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('row', { name: 'Element 0' }));
    dialog = await screen.findByRole('dialog', { name: 'Element 0' });
    expect(within(dialog).getByRole('radio', { name: 'JSON' })).toHaveProperty('disabled', true);
  });

  it('shows the elements by index and loads more', async () => {
    const user = userEvent.setup();
    const { server } = collectionServer();
    renderKey(server, 'queue');
    const table = await screen.findByRole('table', { name: 'Elements of the list' });
    expect(within(table).getByRole('row', { name: 'Element 0' }).textContent).toBe('0item 0');
    expect(screen.getByText('200 of 250 loaded')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('250 elements')).toBeDefined();
  });

  it('adds at the head, changes and deletes an element by index', async () => {
    const user = userEvent.setup();
    const { server, writes } = collectionServer();
    renderKey(server, 'queue');

    await user.click(await screen.findByRole('button', { name: 'Add element' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add element' });
    await user.type(await within(dialog).findByRole('textbox', { name: 'Value' }), 'first');
    await user.click(within(dialog).getByText('At the head (index 0)'));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('row', { name: 'Element 1' }));
    dialog = await screen.findByRole('dialog', { name: 'Element 1' });
    const value = await within(dialog).findByRole('textbox', { name: 'Value' });
    expect(value).toHaveProperty('value', 'item 1');
    await user.type(value, '!');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('row', { name: 'Element 2' }));
    dialog = await screen.findByRole('dialog', { name: 'Element 2' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await user.click(within(dialog).getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(writes).toHaveLength(3));

    const queue = { ...ref, key: 'queue' };
    expect(writes).toEqual([
      {
        route: 'POST /api/v3/lists/items',
        body: { ...queue, value: 'first', valueEncoding: 'utf8', position: 'head' },
        query: {},
      },
      {
        route: 'PUT /api/v3/lists/items',
        body: { ...queue, index: 1, value: 'item 1!', valueEncoding: 'utf8' },
        query: {},
      },
      { route: 'DELETE /api/v3/lists/items', body: undefined, query: { ...queue, index: '2' } },
    ]);
  });
});

describe('set', () => {
  it('reads all SSCAN steps once each member and changes members by name', async () => {
    const user = userEvent.setup();
    const { server, writes } = collectionServer();
    renderKey(server, 'tags');
    const table = await screen.findByRole('table', { name: 'Members of the set' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(5));
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['Member', 'a', 'b', 'c', '\\xff\\x01']);

    await user.click(within(table).getByRole('row', { name: 'b' }));
    let dialog = await screen.findByRole('dialog', { name: 'Member' });
    const value = await within(dialog).findByRole('textbox', { name: 'Value' });
    await user.clear(value);
    await user.type(value, 'beta');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(within(table).getByRole('row', { name: '\\xff\\x01' }));
    dialog = await screen.findByRole('dialog', { name: 'Member' });
    // ui.binaryAsHex: a binary value opens as hex dump; as text it has escapes and cannot be edited
    expect(within(dialog).getByRole('region', { name: 'Value as hex dump' })).toBeTruthy();
    await user.click(within(dialog).getByText('Text'));
    expect(await within(dialog).findByRole('textbox', { name: 'Value' })).toHaveProperty('readOnly', true);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await user.click(within(dialog).getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(writes).toHaveLength(2));

    const tags = { ...ref, key: 'tags' };
    expect(writes).toEqual([
      {
        route: 'PUT /api/v3/sets/members',
        body: { ...tags, member: 'b', memberEncoding: 'utf8', newMember: 'beta', newMemberEncoding: 'utf8' },
        query: {},
      },
      {
        route: 'DELETE /api/v3/sets/members',
        body: undefined,
        query: { ...tags, member: binaryMember, memberEncoding: 'base64' },
      },
    ]);
  });
});

describe('sorted set', () => {
  it('shows the scores, checks a new score and changes only the score of a binary member', async () => {
    const user = userEvent.setup();
    const { server, writes } = collectionServer();
    renderKey(server, 'scores');
    const table = await screen.findByRole('table', { name: 'Members of the sorted set' });
    expect(within(table).getByRole('row', { name: 'alice, score 10' }).textContent).toBe('10alice');

    await user.click(within(table).getByRole('row', { name: '\\xff\\x01, score -inf' }));
    const dialog = await screen.findByRole('dialog', { name: 'Member' });
    const score = within(dialog).getByRole('textbox', { name: /Score/ });
    await user.clear(score);
    await user.type(score, 'abc');
    expect(within(dialog).getByText('Not a score')).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await user.clear(score);
    await user.type(score, '2.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      route: 'PUT /api/v3/zsets/members',
      // the client adds the default encoding of the new member; without newMember the server ignores it
      body: {
        ...ref,
        key: 'scores',
        member: binaryMember,
        memberEncoding: 'base64',
        score: '2.5',
        newMemberEncoding: 'utf8',
      },
      query: {},
    });
  });
});

describe('read-only mode', () => {
  it('shows elements without add, save and delete', async () => {
    const user = userEvent.setup();
    const { server } = collectionServer();
    renderKey(server, 'scores', { readOnly: true });
    await user.click(await screen.findByRole('row', { name: 'alice, score 10' }));
    const dialog = await screen.findByRole('dialog', { name: 'Member' });
    expect(await within(dialog).findByRole('textbox', { name: 'Value' })).toHaveProperty('readOnly', true);
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
  });
});
