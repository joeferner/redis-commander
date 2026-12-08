// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { KeyInfo, SetStringRequest, StringValue, UiConfig } from '../api/api.gen';
import type { CodeEditorProps } from '../components/CodeEditor';
import { UiConfigContext } from '../shell/UiConfigContext';
import { json, problem, renderWithServer, type FakeServer } from '../test/renderApp';
import { hexRow } from './HexView';
import { KeyDetails } from './KeyDetails';

// CodeMirror needs a layout jsdom does not have: a text area stands in for it
vi.mock('../components/CodeEditor', () => ({
  default: (props: CodeEditorProps) => (
    <textarea
      aria-label={props.label}
      value={props.value}
      readOnly={props.readOnly}
      data-language={props.language}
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

/** A server with one string key "greeting" holding the value */
function stringServer(initial: StringValue, ttl = -1) {
  let value = initial;
  const saved: SetStringRequest[] = [];
  const server: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
    if (request.query.get('key') !== 'greeting' && route !== 'PUT /api/v3/strings') {
      return problem(404, 'No such key');
    }
    if (route === 'GET /api/v3/keys/info') {
      const info: KeyInfo = { key: 'greeting', keyEncoding: 'utf8', type: 'string', ttl };
      return json(info);
    }
    if (route === 'GET /api/v3/strings') return json(value);
    if (route === 'PUT /api/v3/strings') {
      const body = request.body as SetStringRequest;
      saved.push(body);
      value = { type: 'string', value: body.value, valueEncoding: body.valueEncoding };
      return { status: 204 };
    }
    return undefined;
  };
  return { server, saved };
}

function renderKey(server: FakeServer, changes: Partial<UiConfig> = {}, key = 'greeting') {
  return renderWithServer(
    <UiConfigContext value={{ ...config, ...changes }}>
      <KeyDetails connectionId="c1" name={{ key, keyEncoding: 'utf8' }} />
    </UiConfigContext>,
    server,
  );
}

const text = (value: string): StringValue => ({ type: 'string', value, valueEncoding: 'utf8' });

describe('KeyDetails of a string', () => {
  it('shows the type and TTL and saves the edited value', async () => {
    const user = userEvent.setup();
    const { server, saved } = stringServer(text('hello'), 3725);
    renderKey(server);

    const editor = await screen.findByRole('textbox', { name: 'Value' });
    expect(editor).toHaveProperty('value', 'hello');
    expect(screen.getByText('string')).toBeDefined();
    expect(screen.getByText('TTL 1 h 2 min')).toBeDefined();
    expect(screen.getByText('5 bytes')).toBeDefined();
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toHaveProperty('disabled', true);

    await user.type(editor, ' world');
    expect(screen.getByText('11 bytes')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    expect(editor).toHaveProperty('value', 'hello');

    await user.type(editor, '!');
    await user.click(saveButton);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({
      connectionId: 'c1',
      key: 'greeting',
      keyEncoding: 'utf8',
      value: 'hello!',
      valueEncoding: 'utf8',
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true));
    expect(screen.getByRole('textbox', { name: 'Value' })).toHaveProperty('value', 'hello!');
  });

  it('shows JSON as tree if configured and formats it', async () => {
    const user = userEvent.setup();
    const { server } = stringServer(text('{"user":{"name":"alice"},"tags":["a"]}'));
    renderKey(server, { jsonViewAsDefault: ['string'] });

    expect(await screen.findByRole('tree', { name: 'Value as JSON' })).toBeDefined();
    expect(screen.getByText('"alice"')).toBeDefined();
    await user.click(screen.getByRole('radio', { name: 'Text' }));
    await user.click(screen.getByRole('button', { name: 'Format JSON' }));
    const editor = screen.getByRole('textbox', { name: 'Value' });
    expect((editor as HTMLTextAreaElement).value).toBe(
      JSON.stringify({ user: { name: 'alice' }, tags: ['a'] }, null, 2),
    );
    expect(editor.getAttribute('data-language')).toBe('json');
  });

  it('shows binary values as hex dump and does not edit them', async () => {
    const user = userEvent.setup();
    const { server } = stringServer({ type: 'string', value: btoa('A\xff\x00'), valueEncoding: 'base64' });
    renderKey(server);

    const dump = await screen.findByRole('region', { name: 'Value as hex dump' });
    expect(dump.textContent).toBe('0000000041 ff 00A..');
    expect(screen.getByText('3 bytes · binary')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Text' }));
    const editor = screen.getByRole('textbox', { name: 'Value' });
    expect(editor).toHaveProperty('value', 'A\\xff\\x00');
    expect(editor).toHaveProperty('readOnly', true);
  });

  it('does not edit in read-only mode', async () => {
    const { server } = stringServer(text('hello'));
    renderKey(server, { readOnly: true });
    expect(await screen.findByRole('textbox', { name: 'Value' })).toHaveProperty('readOnly', true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('tells when the key is gone', async () => {
    const { server } = stringServer(text('hello'));
    renderKey(server, {}, 'expired');
    expect(await screen.findByText('The key does not exist')).toBeDefined();
  });
});

describe('hexRow', () => {
  it('shows the offset, 16 bytes in hex with a gap after 8, and ASCII', () => {
    const bytes = Uint8Array.from({ length: 20 }, (_, index) => 0x41 + index);
    expect(hexRow(bytes, 0)).toEqual({
      offset: '00000000',
      hex: '41 42 43 44 45 46 47 48  49 4a 4b 4c 4d 4e 4f 50',
      ascii: 'ABCDEFGHIJKLMNOP',
    });
    expect(hexRow(bytes, 16)).toEqual({ offset: '00000010', hex: '51 52 53 54', ascii: 'QRST' });
  });
});
