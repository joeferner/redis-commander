// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { KeyInfo, SetValue, StreamValue, StringValue, UiConfig } from '../../api/api.gen';
import type { CodeEditorProps } from '../../components/CodeEditor';
import { UiConfigContext } from '../../shell/UiConfigContext';
import { json, problem, renderWithServer, type FakeServer } from '../../test/renderApp';
import { fromBytes } from '../../api/bytes';
import { KeyDetails } from '../KeyDetails';
import { compress } from './testData';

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
  binaryAsHex: false,
  maxHashFieldSize: 0,
  readOnly: false,
  defaultSentinelGroup: 'mymaster',
  flushOnImport: false,
};

const gzipped = fromBytes(await compress(new TextEncoder().encode('{"compressed":true}'), 'gzip')).text;

/** "zipped": a gzip string; "packed": a set with the base64 text of gzip data; "log": a stream with a gzip value */
const server: FakeServer = (request) => {
  const route = `${request.method} ${request.path}`;
  const key = request.query.get('key') ?? '';
  const types: Record<string, string> = { zipped: 'string', packed: 'set', log: 'stream' };
  if (!types[key]) return problem(404, 'No such key');
  if (route === 'GET /api/v3/keys/info') {
    const info: KeyInfo = { key, keyEncoding: 'utf8', type: types[key], ttl: -1 };
    return json(info);
  }
  if (route === 'GET /api/v3/strings') {
    const value: StringValue = { type: 'string', value: gzipped, valueEncoding: 'base64' };
    return json(value);
  }
  if (route === 'GET /api/v3/sets') {
    const value: SetValue = {
      type: 'set',
      cursor: '0',
      members: [{ member: gzipped, memberEncoding: 'utf8' }],
      length: 1,
    };
    return json(value);
  }
  if (route === 'GET /api/v3/streams') {
    const value: StreamValue = {
      type: 'stream',
      entries: [
        {
          id: '1-0',
          fields: [
            { name: 'body', nameEncoding: 'utf8', value: gzipped, valueEncoding: 'base64' },
            { name: 'plain', nameEncoding: 'utf8', value: 'hi', valueEncoding: 'utf8' },
          ],
        },
      ],
      length: 1,
    };
    return json(value);
  }
  return undefined;
};

function renderKey(key: string) {
  return renderWithServer(
    <UiConfigContext value={config}>
      <KeyDetails connectionId="c1" name={{ key, keyEncoding: 'utf8' }} />
    </UiConfigContext>,
    server,
  );
}

async function choose(user: UserEvent, container: HTMLElement, label: string, option: string) {
  await user.click(within(container).getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('Decode as', () => {
  it('shows a string decoded below the raw value, which stays', async () => {
    const user = userEvent.setup();
    renderKey('zipped');
    const raw = await screen.findByRole('textbox', { name: 'Value' });
    await choose(user, document.body, 'Decode as', 'gzip');
    const decoded = await screen.findByRole('region', { name: 'Decoded value' });
    expect(await within(decoded).findByRole('textbox', { name: 'Decoded value' })).toHaveProperty(
      'value',
      '{"compressed":true}',
    );
    expect(within(decoded).getByText('gzip: 19 bytes')).toBeDefined();
    expect(raw.isConnected).toBe(true);
  });

  it('tells when the value is not in the format', async () => {
    const user = userEvent.setup();
    renderKey('zipped');
    await screen.findByRole('textbox', { name: 'Value' });
    await choose(user, document.body, 'Decode as', 'base64');
    const decoded = await screen.findByRole('region', { name: 'Decoded value' });
    expect(await within(decoded).findByText('The value is not base64 text.')).toBeDefined();
  });

  it('decodes an element twice: base64, then gzip', async () => {
    const user = userEvent.setup();
    renderKey('packed');
    await user.click(await screen.findByRole('row', { name: gzipped }));
    const dialog = await screen.findByRole('dialog', { name: 'Member' });
    await choose(user, dialog, 'Decode as', 'base64');
    const first = await within(dialog).findByRole('region', { name: 'Decoded value' });
    expect(await within(first).findByText(/^base64: \d+ bytes · binary$/)).toBeDefined();
    await choose(user, first, 'Decode the decoded value as', 'gzip');
    const second = await within(dialog).findByRole('region', { name: 'Decoded value 2' });
    expect(await within(second).findByRole('textbox', { name: 'Decoded value 2' })).toHaveProperty(
      'value',
      '{"compressed":true}',
    );
  });

  it('decodes the values of a stream entry', async () => {
    const user = userEvent.setup();
    renderKey('log');
    await user.click(await screen.findByRole('row', { name: /^1-0:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Entry 1-0' });
    await choose(user, dialog, 'Decode the values as', 'gzip');
    const cells = within(dialog).getByRole('table', { name: 'Fields of the entry' });
    expect(await within(cells).findByText('{"compressed":true}')).toBeDefined();
    expect(await within(cells).findByText('The value is not gzip data, or it is cut off.')).toBeDefined();
  });
});
