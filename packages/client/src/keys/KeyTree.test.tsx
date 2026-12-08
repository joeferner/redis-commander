// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Connection, KeyTreeNode, KeyTreePage } from '../api/api.gen';
import { json, problem, renderWithServer, type FakeRequest, type FakeServer } from '../test/renderApp';
import { UiConfigContext } from '../shell/UiConfigContext';
import { TEST_UI_CONFIG } from '../test/uiConfig';
import type { KeyAction } from './actions/KeyActionDialog';
import { KeyTree, type SelectedKey } from './KeyTree';
import { nameBytes, nameOf } from './keyNames';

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

/** A server whose key tree holds the keys (as bytes), grouped by ":" like the server does */
function treeServer(keys: Uint8Array[]) {
  const requests: FakeRequest[] = [];
  let failing = false;
  const server: FakeServer = (request) => {
    if (request.path !== '/api/v3/keys/tree') return undefined;
    requests.push(request);
    if (failing) return problem(503, 'Redis is not reachable');
    const q = request.query;
    const prefix = nameBytes({
      key: q.get('prefix') ?? '',
      keyEncoding: q.get('prefixEncoding') === 'base64' ? 'base64' : 'utf8',
    });
    const entries = new Map<string, { bytes: Uint8Array; folder: boolean; count: number }>();
    for (const key of keys) {
      if (key.length <= prefix.length || !prefix.every((byte, index) => key[index] === byte)) continue;
      const rest = key.slice(prefix.length);
      const fold = rest.indexOf(0x3a);
      const part = fold < 0 ? rest : rest.slice(0, fold + 1);
      const id = `${fold < 0 ? 'k' : 'f'}${Array.from(part).join(',')}`;
      const entry = entries.get(id) ?? { bytes: part, folder: fold >= 0, count: 0 };
      if (entry.folder) entry.count++;
      entries.set(id, entry);
    }
    const sorted = [...entries.values()].sort((a, b) => compare(a.bytes, b.bytes));
    const offset = Number(q.get('offset') ?? 0);
    const limit = Number(q.get('limit') ?? 1000);
    const nodes = sorted.slice(offset, offset + limit).map((entry): KeyTreeNode => {
      const name = nameOf(entry.bytes);
      return entry.folder
        ? { name: name.key, nameEncoding: name.keyEncoding, folder: true, count: entry.count }
        : { name: name.key, nameEncoding: name.keyEncoding, folder: false, count: 0, type: 'string' };
    });
    const page: KeyTreePage = { nodes, total: sorted.length };
    return json(page);
  };
  return { server, requests, fail: (value: boolean) => (failing = value) };
}

function compare(a: Uint8Array, b: Uint8Array): number {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return a.length - b.length;
}

const text = (...keys: string[]) => keys.map((key) => new TextEncoder().encode(key));

function Tree(props: { pageSize?: number; onAction?: (action: KeyAction) => void; readOnly?: boolean }) {
  const [selected, setSelected] = useState<SelectedKey | null>(null);
  const { readOnly = false, ...rest } = props;
  return (
    <UiConfigContext value={{ ...TEST_UI_CONFIG, readOnly }}>
      <KeyTree connection={connection} selected={selected?.name ?? null} onSelect={setSelected} {...rest} />
      <output>{selected ? `selected ${selected.name.key} (${selected.name.keyEncoding})` : 'none'}</output>
    </UiConfigContext>
  );
}

const item = (name: string) => screen.findByRole('treeitem', { name: new RegExp(`^${name}\\b`) });

describe('KeyTree', () => {
  it('loads a folder when it is expanded and selects a key', async () => {
    const user = userEvent.setup();
    const { server, requests } = treeServer(text('user:1', 'user:2', 'user:admin:x', 'config'));
    renderWithServer(<Tree />, server);

    const user1 = await item('user');
    expect(user1.getAttribute('aria-expanded')).toBe('false');
    expect(user1.getAttribute('aria-description')).toBe('3 keys');
    expect(screen.getAllByRole('treeitem').map((row) => row.getAttribute('aria-level'))).toEqual(['1', '1']);

    await user.click(user1);
    expect((await item('admin')).getAttribute('aria-level')).toBe('2');
    expect(user1.getAttribute('aria-expanded')).toBe('true');
    expect(requests.map((request) => request.query.get('prefix'))).toEqual(['', 'user:']);

    await user.click(await item('2'));
    expect(screen.getByText('selected user:2 (utf8)')).toBeDefined();
    expect((await item('2')).getAttribute('aria-selected')).toBe('true');
  });

  it('works with the keyboard', async () => {
    const user = userEvent.setup();
    const { server } = treeServer(text('a:1', 'a:2', 'b'));
    renderWithServer(<Tree />, server);
    const tree = await screen.findByRole('tree', { name: 'Keys of local' });
    await item('a');
    const activeLabel = () =>
      document.getElementById(tree.getAttribute('aria-activedescendant') ?? '')?.textContent ?? '';

    tree.focus();
    expect(activeLabel()).toMatch(/^▸a/);
    await user.keyboard('{ArrowRight}');
    await item('1');
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(activeLabel()).toMatch(/2/);
    await user.keyboard('{Enter}');
    expect(screen.getByText('selected a:2 (utf8)')).toBeDefined();
    await user.keyboard('{ArrowLeft}');
    expect(activeLabel()).toMatch(/^▾a/);
    await user.keyboard('{ArrowLeft}');
    expect(screen.queryByRole('treeitem', { name: /^1\b/ })).toBeNull();
    await user.keyboard('{End}{Enter}');
    expect(screen.getByText('selected b (utf8)')).toBeDefined();
  });

  it('loads the next page when it scrolls into view', async () => {
    const { server, requests } = treeServer(text(...Array.from({ length: 7 }, (_, index) => `k${index}`)));
    renderWithServer(<Tree pageSize={3} />, server);
    // the rows fit into the 600 pixels of the test: the pages load one after the other
    await item('k6');
    expect(requests.map((request) => request.query.get('offset'))).toEqual(['0', '3', '6']);
    expect(screen.queryByText(/Load more/)).toBeNull();
  });

  it('shows the binary names escaped and expands them', async () => {
    const user = userEvent.setup();
    const binary = Uint8Array.from([0xff, 0x3a, 0x61]);
    const { server, requests } = treeServer([binary]);
    renderWithServer(<Tree />, server);
    await user.click(await item('\\\\xff'));
    await user.click(await item('a'));
    expect(requests.at(-1)?.query.get('prefixEncoding')).toBe('base64');
    expect(screen.getByText(`selected ${btoa('\xff:a')} (base64)`)).toBeDefined();
  });

  it('refreshes a folder from its context menu, shows errors and retries', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { server, requests, fail } = treeServer(text('a:1'));
    renderWithServer(<Tree />, server);

    const folder = await item('a');
    await user.pointer({ keys: '[MouseRight]', target: folder });
    const menu = await screen.findByRole('menu');
    await user.click(await within(menu).findByRole('menuitem', { name: 'Copy prefix' }));
    expect(writeText).toHaveBeenCalledWith('a:');

    await user.click(folder);
    await item('1');
    fail(true);
    await user.pointer({ keys: '[MouseRight]', target: folder });
    await user.click(await within(await screen.findByRole('menu')).findByRole('menuitem', { name: 'Refresh' }));
    expect(await screen.findByText('Redis is not reachable')).toBeDefined();
    expect(requests.at(-1)?.query.get('prefix')).toBe('a:');

    fail(false);
    await user.click(screen.getByText('Retry'));
    await item('1');
  });

  it('refreshes the whole tree', async () => {
    const user = userEvent.setup();
    const { server, requests } = treeServer(text('a'));
    renderWithServer(<Tree />, server);
    await item('a');
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(requests).toHaveLength(2));
    await act(() => Promise.resolve());
  });
});
