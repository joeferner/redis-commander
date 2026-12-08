// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { HashField, HashValue, KeyInfo, StreamValue, UiConfig } from '../../api/api.gen';
import type { CodeEditorProps } from '../../components/CodeEditor';
import { UiConfigContext } from '../../shell/UiConfigContext';
import { json, problem, renderWithServer, type FakeRequest, type FakeServer } from '../../test/renderApp';
import { KeyDetails } from '../KeyDetails';
import { STREAM_ID_PATTERN } from './preview';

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

const binary = btoa('\xff\x01');

/** A server with a hash "user" (read in two HSCAN steps, "name" twice) and a stream "events"; it records the writes */
function hashStreamServer() {
  const writes: { route: string; body: unknown; query: Record<string, string> }[] = [];
  const reads: string[] = [];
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
      const types: Record<string, string> = { user: 'hash', events: 'stream' };
      const type = types[key ?? ''];
      if (!type) return problem(404, 'No such key');
      const info: KeyInfo = { key: key ?? '', keyEncoding: 'utf8', type, ttl: -1 };
      return json(info);
    }
    if (route === 'GET /api/v3/hashes') {
      const steps: Record<string, HashValue> = {
        '0': {
          type: 'hash',
          cursor: '5',
          fields: [
            { field: 'name', fieldEncoding: 'utf8', value: 'Ada', valueEncoding: 'utf8', valueLength: 3 },
            { field: 'bio', fieldEncoding: 'utf8', valueLength: 4096 },
          ],
          length: 3,
        },
        '5': {
          type: 'hash',
          cursor: '0',
          fields: [
            { field: 'name', fieldEncoding: 'utf8', value: 'Ada', valueEncoding: 'utf8', valueLength: 3 },
            { field: binary, fieldEncoding: 'base64', value: binary, valueEncoding: 'base64', valueLength: 2 },
          ],
          length: 3,
        },
      };
      return json(steps[q.get('cursor') ?? '0']);
    }
    if (route === 'GET /api/v3/hashes/fields') {
      reads.push(q.get('field') ?? '');
      const field: HashField = { field: 'bio', fieldEncoding: 'utf8', value: 'a long story', valueEncoding: 'utf8' };
      return json(field);
    }
    if (route === 'GET /api/v3/streams') {
      const page: StreamValue = {
        type: 'stream',
        entries: [
          {
            id: '1-0',
            fields: [
              { name: 'temp', nameEncoding: 'utf8', value: '21', valueEncoding: 'utf8' },
              { name: 'note', nameEncoding: 'utf8', value: 'line 1\nline 2', valueEncoding: 'utf8' },
            ],
          },
          { id: '2-0', fields: [{ name: 'raw', nameEncoding: 'utf8', value: binary, valueEncoding: 'base64' }] },
          { id: '3-0', fields: [{ name: 'doc', nameEncoding: 'utf8', value: '{"ok":true}', valueEncoding: 'utf8' }] },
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
  return { server, writes, reads };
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

describe('hash', () => {
  it('reads all HSCAN steps once each field and loads a value left out of a page', async () => {
    const user = userEvent.setup();
    const { server, reads } = hashStreamServer();
    renderKey(server, 'user');
    const table = await screen.findByRole('table', { name: 'Fields of the hash' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['FieldValue', 'nameAda', 'bio(4.0 KiB, not loaded)', '\\xff\\x01\\xff\\x01']);

    await user.click(within(table).getByRole('row', { name: 'bio: (4.0 KiB, not loaded)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Field' });
    expect(await within(dialog).findByRole('textbox', { name: 'Value' })).toHaveProperty('value', 'a long story');
    expect(reads).toEqual(['bio']);
  });

  it('adds, renames and changes, and deletes fields', async () => {
    const user = userEvent.setup();
    const { server, writes } = hashStreamServer();
    renderKey(server, 'user');

    await user.click(await screen.findByRole('button', { name: 'Add field' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add field' });
    const add = within(dialog).getByRole('button', { name: 'Add' });
    expect(add).toHaveProperty('disabled', true);
    await user.type(within(dialog).getByRole('textbox', { name: 'Field' }), 'empty');
    // a field may have an empty value
    await user.click(add);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(await screen.findByRole('row', { name: 'name: Ada' }));
    dialog = await screen.findByRole('dialog', { name: 'Field' });
    const name = within(dialog).getByRole('textbox', { name: 'Field' });
    await user.clear(name);
    await user.type(name, 'first');
    await user.type(await within(dialog).findByRole('textbox', { name: 'Value' }), '!');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // a binary field keeps its name and value
    await user.click(screen.getByRole('row', { name: '\\xff\\x01: \\xff\\x01' }));
    dialog = await screen.findByRole('dialog', { name: 'Field' });
    expect(within(dialog).getByRole('textbox', { name: 'Field' })).toHaveProperty('readOnly', true);
    // ui.binaryAsHex: a binary value opens as hex dump; as text it has escapes and cannot be edited
    expect(within(dialog).getByRole('region', { name: 'Value as hex dump' })).toBeTruthy();
    await user.click(within(dialog).getByText('Text'));
    expect(await within(dialog).findByRole('textbox', { name: 'Value' })).toHaveProperty('readOnly', true);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await user.click(within(dialog).getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(writes).toHaveLength(3));

    const user1 = { ...ref, key: 'user' };
    expect(writes).toEqual([
      {
        route: 'POST /api/v3/hashes/fields',
        body: { ...user1, field: 'empty', fieldEncoding: 'utf8', value: '', valueEncoding: 'utf8' },
        query: {},
      },
      {
        route: 'PUT /api/v3/hashes/fields',
        body: {
          ...user1,
          field: 'name',
          fieldEncoding: 'utf8',
          newField: 'first',
          newFieldEncoding: 'utf8',
          value: 'Ada!',
          valueEncoding: 'utf8',
        },
        query: {},
      },
      {
        route: 'DELETE /api/v3/hashes/fields',
        body: undefined,
        query: { ...user1, field: binary, fieldEncoding: 'base64' },
      },
    ]);
  });

  it('only shows the fields when read-only', async () => {
    const user = userEvent.setup();
    const { server } = hashStreamServer();
    renderKey(server, 'user', { readOnly: true });
    await user.click(await screen.findByRole('row', { name: 'name: Ada' }));
    const dialog = await screen.findByRole('dialog', { name: 'Field' });
    expect(within(dialog).getByRole('textbox', { name: 'Field' })).toHaveProperty('readOnly', true);
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add field' })).toBeNull();
  });
});

describe('stream', () => {
  it('shows JSON values as tree if ui.jsonViewAsDefault names streams', async () => {
    const user = userEvent.setup();
    const { server } = hashStreamServer();
    const view = renderKey(server, 'events', { jsonViewAsDefault: ['stream'] });
    await user.click(await screen.findByRole('row', { name: '3-0: doc={"ok":true}' }));
    let dialog = await screen.findByRole('dialog', { name: 'Entry 3-0' });
    expect(within(dialog).getByRole('tree', { name: 'Value of doc as JSON' })).toBeTruthy();
    await user.click(within(dialog).getByText('Text'));
    expect(within(dialog).queryByRole('tree', { name: 'Value of doc as JSON' })).toBeNull();
    expect(within(dialog).getByRole('cell', { name: '{"ok":true}' })).toBeTruthy();
    view.unmount();

    renderKey(server, 'events');
    await user.click(await screen.findByRole('row', { name: '3-0: doc={"ok":true}' }));
    dialog = await screen.findByRole('dialog', { name: 'Entry 3-0' });
    expect(within(dialog).getByRole('cell', { name: '{"ok":true}' })).toBeTruthy();
    // no JSON value: no choice
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('row', { name: '1-0: temp=21 note=line 1⏎line 2' }));
    dialog = await screen.findByRole('dialog', { name: 'Entry 1-0' });
    expect(within(dialog).queryByRole('radiogroup', { name: 'Show the values as' })).toBeNull();
  });

  it('shows the entries and the fields of one, and deletes it', async () => {
    const user = userEvent.setup();
    const { server, writes } = hashStreamServer();
    renderKey(server, 'events');
    const table = await screen.findByRole('table', { name: 'Entries of the stream' });
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['IDFields', '1-0temp=21 note=line 1⏎line 2', '2-0raw=\\xff\\x01', '3-0doc={"ok":true}']);

    await user.click(within(table).getByRole('row', { name: '1-0: temp=21 note=line 1⏎line 2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Entry 1-0' });
    const fields = within(dialog).getByRole('table', { name: 'Fields of the entry' });
    expect(
      within(fields)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['temp', '21', 'note', 'line 1\nline 2']);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await user.click(within(dialog).getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      route: 'DELETE /api/v3/streams/entries',
      body: undefined,
      query: { ...ref, key: 'events', id: '1-0' },
    });
  });

  it('adds an entry with several fields', async () => {
    const user = userEvent.setup();
    const { server, writes } = hashStreamServer();
    renderKey(server, 'events');
    await user.click(await screen.findByRole('button', { name: 'Add entry' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add entry' });
    const add = within(dialog).getByRole('button', { name: 'Add' });
    expect(add).toHaveProperty('disabled', true);

    await user.type(within(dialog).getByRole('textbox', { name: 'Name 1' }), 'temp');
    await user.type(within(dialog).getByRole('textbox', { name: 'Value 1' }), '22');
    await user.click(within(dialog).getByRole('button', { name: 'Add field' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Name 2' }), 'unit');
    await user.type(within(dialog).getByRole('textbox', { name: 'Value 2' }), 'C');
    const id = within(dialog).getByRole('textbox', { name: 'ID' });
    await user.clear(id);
    await user.type(id, '5-');
    expect(add).toHaveProperty('disabled', true);
    await user.type(id, '*');
    await user.click(add);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      route: 'POST /api/v3/streams/entries',
      body: {
        ...ref,
        key: 'events',
        id: '5-*',
        fields: [
          { name: 'temp', nameEncoding: 'utf8', value: '22', valueEncoding: 'utf8' },
          { name: 'unit', nameEncoding: 'utf8', value: 'C', valueEncoding: 'utf8' },
        ],
      },
      query: {},
    });
  });

  it('takes the entry ids XADD takes', () => {
    expect(['*', '5', '5-1', '5-*', ' 5-1 '.trim()].every((id) => STREAM_ID_PATTERN.test(id))).toBe(true);
    expect(['', '-', '5-', 'a', '*-1', '5-1-2'].some((id) => STREAM_ID_PATTERN.test(id))).toBe(false);
  });
});
