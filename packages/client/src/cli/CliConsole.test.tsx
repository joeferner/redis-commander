// @vitest-environment jsdom
import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection, ExecRequest, RedisReply } from '../api/api.gen';
import { json, problem, renderWithServer, type FakeServer } from '../test/renderApp';
import { CliConsole } from './CliConsole';
import { MAX_HISTORY, useCommandHistory } from './useCommandHistory';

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

/** A server whose Redis answers GET, PING and SELECT; it records the command lines */
function cliServer() {
  const lines: string[] = [];
  const server: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
    if (route === 'GET /api/v3/commands') return json(['GET key', 'GETSET key value', 'PING', 'SELECT index']);
    if (route === 'GET /api/v3/keys/search') {
      // SCAN MATCH "st*": the keys of the database starting with "st"
      const prefix = (request.query.get('pattern') ?? '').replace(/\*$/, '');
      const keys = ['str', 'stream:1', 'other', 'st ring'].filter((key) => key.startsWith(prefix));
      return json({ keys: keys.map((key) => ({ key, keyEncoding: 'utf8' })), truncated: false });
    }
    if (route === 'POST /api/v3/exec') {
      const { command } = request.body as ExecRequest;
      lines.push(command);
      const name = command.split(' ')[0]?.toUpperCase();
      let reply: RedisReply;
      if (name === 'GET') reply = { type: 'string', value: 'hello', valueEncoding: 'utf8' };
      else if (name === 'PING') reply = { type: 'string', value: 'PONG', valueEncoding: 'utf8' };
      else if (name === 'SELECT') reply = { type: 'string', value: 'OK', valueEncoding: 'utf8' };
      else if (name === 'SET') return problem(403, 'Read-only mode: only read commands run');
      else reply = { type: 'error', message: `ERR unknown command '${name}'` };
      return json(reply);
    }
    return undefined;
  };
  return { server, lines };
}

function renderCli() {
  const { server, lines } = cliServer();
  renderWithServer(<CliConsole connection={connection} expanded />, server);
  return { lines, input: screen.getByRole('textbox', { name: 'Command' }), output: screen.getByRole('log') };
}

describe('CliConsole', () => {
  // the history is kept in the localStorage of jsdom, which the tests share
  beforeEach(() => localStorage.clear());

  it('runs commands and prints the replies, errors in red', async () => {
    const user = userEvent.setup();
    const { input, output } = renderCli();
    await user.type(input, 'GET greeting{Enter}');
    expect(await within(output).findByText('"hello"')).toBeDefined();
    expect(within(output).getByText('GET greeting')).toBeDefined();
    await user.type(input, 'NOPE{Enter}');
    expect(await within(output).findByText("(error) ERR unknown command 'NOPE'")).toBeDefined();
    await user.type(input, 'SET a b{Enter}');
    expect(await within(output).findByText('Read-only mode: only read commands run')).toBeDefined();
    await user.type(input, '{Control>}l{/Control}');
    expect(within(output).queryByText('"hello"')).toBeNull();
  });

  it('walks through the history with up and down', async () => {
    const user = userEvent.setup();
    const { input } = renderCli();
    await user.type(input, 'PING{Enter}');
    await user.type(input, 'GET a{Enter}');
    await user.type(input, 'draft');
    await user.keyboard('{ArrowUp}');
    expect(input).toHaveProperty('value', 'GET a');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(input).toHaveProperty('value', 'PING');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveProperty('value', 'GET a');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveProperty('value', 'draft');
  });

  it('suggests and completes command names and shows the syntax', async () => {
    const user = userEvent.setup();
    const { input } = renderCli();
    await user.type(input, 'ge');
    const list = await screen.findByRole('listbox', { name: 'Commands' });
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['GET key', 'GETSET key value']);
    await user.keyboard('{Tab}');
    expect(input).toHaveProperty('value', 'GET');
    // the name typed in full is still a choice, and its syntax shows below the line
    expect(within(list).getByRole('option', { name: 'GET key' })).toBeDefined();
    expect(screen.getAllByText('GET key')).toHaveLength(2);
    await user.type(input, 's');
    await user.keyboard('{Tab}');
    expect(input).toHaveProperty('value', 'GETSET ');
    expect(screen.getByText('GETSET key value')).toBeDefined();

    // a name typed in full is a choice; the arrows and enter choose it
    await user.clear(input);
    await user.type(input, 'get');
    expect(
      within(await screen.findByRole('listbox', { name: 'Commands' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['GET key', 'GETSET key value']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(input).toHaveProperty('value', 'GET ');

    await user.clear(input);
    await user.type(input, 'pi');
    await user.click(await screen.findByRole('option', { name: 'PING' }));
    expect(input).toHaveProperty('value', 'PING ');
  });

  it('suggests and completes key names where the command has a key', async () => {
    const user = userEvent.setup();
    const { input } = renderCli();
    await user.type(input, 'GET st');
    const list = await screen.findByRole('listbox', { name: 'Keys' });
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['st ring', 'str', 'stream:1']);
    await user.type(input, 'r');
    await user.keyboard('{Tab}');
    expect(input).toHaveProperty('value', 'GET str');
    await user.type(input, 'e');
    await user.keyboard('{Tab}');
    expect(input).toHaveProperty('value', 'GET stream:1 ');

    await user.clear(input);
    await user.type(input, 'GET st');
    await user.click(await screen.findByRole('option', { name: 'st ring' }));
    expect(input).toHaveProperty('value', 'GET "st ring" ');
  });

  it('asks before a command that changes the shared connection', async () => {
    const user = userEvent.setup();
    const { input, output, lines } = renderCli();
    await user.type(input, 'select 2{Enter}');
    expect(screen.getByText(/changes the Redis connection that all users/)).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(lines).toEqual([]);
    await user.type(input, 'select 2{Enter}');
    await user.click(screen.getByRole('button', { name: 'Run' }));
    expect(await within(output).findByText('"OK"')).toBeDefined();
    expect(lines).toEqual(['select 2']);
  });
});

describe('useCommandHistory', () => {
  function memoryStorage(): Storage {
    const items = new Map<string, string>();
    return {
      get length() {
        return items.size;
      },
      clear: () => items.clear(),
      getItem: (key) => items.get(key) ?? null,
      key: (index) => [...items.keys()][index] ?? null,
      removeItem: (key) => items.delete(key),
      setItem: (key, value) => items.set(key, value),
    };
  }

  it('keeps the lines in the storage, without repeats in a row, at most MAX_HISTORY', () => {
    const storage = memoryStorage();
    const first = renderHook(() => useCommandHistory(storage));
    act(() => first.result.current.add('a'));
    act(() => first.result.current.add('a'));
    act(() => first.result.current.add('b'));
    expect(renderHook(() => useCommandHistory(storage)).result.current.lines).toEqual(['a', 'b']);
    for (let index = 0; index < MAX_HISTORY + 5; index++) act(() => first.result.current.add(`c${index}`));
    expect(JSON.parse(storage.getItem('redisCommander.cliHistory') ?? '[]')).toHaveLength(MAX_HISTORY);
  });

  it('starts empty with a broken storage entry', async () => {
    const storage = memoryStorage();
    storage.setItem('redisCommander.cliHistory', '{not json');
    const { result } = renderHook(() => useCommandHistory(storage));
    await waitFor(() => expect(result.current.lines).toEqual([]));
  });
});
