// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { JsonValue, KeyInfo, ReJsonValue, SetJsonRequest, UiConfig } from '../api/api.gen';
import type { CodeEditorProps } from '../components/CodeEditor';
import { UiConfigContext } from '../shell/UiConfigContext';
import { json, problem, renderWithServer, type FakeServer } from '../test/renderApp';
import { KeyDetails } from './KeyDetails';
import { parseJson } from './ReJsonValueView';

// CodeMirror needs a layout jsdom does not have: a text area stands in for it
vi.mock('../components/CodeEditor', () => ({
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

/** A server with one JSON key "doc" holding the document */
function jsonServer(initial: JsonValue) {
  let value = initial;
  const saved: SetJsonRequest[] = [];
  const server: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
    if (route === 'PUT /api/v3/json') {
      const body = request.body as SetJsonRequest;
      saved.push(body);
      value = body.value;
      return { status: 204 };
    }
    if (request.query.get('key') !== 'doc') return problem(404, 'No such key');
    if (route === 'GET /api/v3/keys/info') {
      const info: KeyInfo = { key: 'doc', keyEncoding: 'utf8', type: 'ReJSON-RL', ttl: -1 };
      return json(info);
    }
    if (route === 'GET /api/v3/json') {
      const document: ReJsonValue = { type: 'ReJSON-RL', value };
      return json(document);
    }
    return undefined;
  };
  return { server, saved };
}

function renderKey(server: FakeServer, changes: Partial<UiConfig> = {}) {
  return renderWithServer(
    <UiConfigContext value={{ ...config, ...changes }}>
      <KeyDetails connectionId="c1" name={{ key: 'doc', keyEncoding: 'utf8' }} />
    </UiConfigContext>,
    server,
  );
}

describe('KeyDetails of a JSON document', () => {
  it('shows the document as tree and saves the edited text', async () => {
    const user = userEvent.setup();
    const { server, saved } = jsonServer({ user: { name: 'alice' }, tags: ['a'] });
    renderKey(server);

    expect(await screen.findByRole('tree', { name: 'Document as JSON tree' })).toBeDefined();
    expect(screen.getByText('"alice"')).toBeDefined();
    await user.click(screen.getByRole('radio', { name: 'Text' }));
    const editor = await screen.findByRole('textbox', { name: 'Document' });
    expect((editor as HTMLTextAreaElement).value).toBe(
      JSON.stringify({ user: { name: 'alice' }, tags: ['a'] }, null, 2),
    );
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toHaveProperty('disabled', true);

    await user.clear(editor);
    await user.type(editor, '{{"n": 1');
    expect(screen.getByText('The text is not valid JSON.')).toBeDefined();
    expect(save).toHaveProperty('disabled', true);
    await user.type(editor, '}');
    await user.click(save);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({ connectionId: 'c1', key: 'doc', keyEncoding: 'utf8', value: { n: 1 } });
    await waitFor(() => expect(save).toHaveProperty('disabled', true));
  });

  it('shows a scalar document as text', async () => {
    const { server } = jsonServer(42);
    renderKey(server);
    expect(await screen.findByRole('textbox', { name: 'Document' })).toHaveProperty('value', '42');
    expect(screen.getByRole('radio', { name: 'Tree' })).toHaveProperty('disabled', true);
  });

  it('does not edit in read-only mode', async () => {
    const user = userEvent.setup();
    const { server } = jsonServer({ a: 1 });
    renderKey(server, { readOnly: true });
    await user.click(await screen.findByRole('radio', { name: 'Text' }));
    expect(await screen.findByRole('textbox', { name: 'Document' })).toHaveProperty('readOnly', true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('parseJson', () => {
  it('takes any JSON value and nothing else', () => {
    expect(parseJson('null')).toEqual({ value: null });
    expect(parseJson(' "x" ')).toEqual({ value: 'x' });
    expect(parseJson('{"a":')).toBeUndefined();
    expect(parseJson('')).toBeUndefined();
  });
});
