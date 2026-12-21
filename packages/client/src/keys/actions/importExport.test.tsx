// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthStatus, Connection, ImportResult, KeyTreePage, SessionTokens } from '../../api/api.gen';
import { SessionStore } from '../../api/session';
import { json, renderApp, type FakeServer } from '../../test/renderApp';
import { TEST_UI_CONFIG } from '../../test/uiConfig';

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

/** A server with the folder "user:" and the key "other"; the import reports one failed command */
function server(options: { signInRequired?: boolean; readOnly?: boolean; flushOnImport?: boolean } = {}) {
  const imports: FormData[] = [];
  let renewals = 0;
  const fake: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
    if (route === 'GET /api/v3/auth/status') {
      const status: AuthStatus = {
        signInRequired: options.signInRequired ?? false,
        ssoEnabled: false,
        passwordSignInEnabled: options.signInRequired ?? false,
        authenticated: false,
        sessionHeader: 'A',
      };
      return json(status);
    }
    if (route === 'POST /api/v3/auth/token') {
      renewals++;
      const tokens: SessionTokens = { bearerToken: `b${renewals}`, queryToken: `q${renewals}` };
      return json(tokens);
    }
    if (route === 'GET /api/v3/config') {
      return json({
        ...TEST_UI_CONFIG,
        readOnly: options.readOnly ?? false,
        flushOnImport: options.flushOnImport ?? false,
      });
    }
    if (route === 'GET /api/v3/connections') return json([connection]);
    if (route === 'GET /api/v3/keys/tree') {
      const page: KeyTreePage = {
        nodes: [
          { name: 'user:', nameEncoding: 'utf8', folder: true, count: 2 },
          { name: 'other', nameEncoding: 'utf8', folder: false, count: 0, type: 'string' },
        ],
        total: 2,
      };
      return json(page);
    }
    if (route === 'POST /api/v3/import') {
      imports.push(request.body as FormData);
      const result: ImportResult = { imported: 2, failed: 1, errors: ['line 3: ERR unknown command'] };
      return json(result);
    }
    return undefined;
  };
  return { fake, imports, renewals: () => renewals };
}

/** The urls the app makes the browser download */
function captureDownloads() {
  const urls: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    urls.push(this.getAttribute('href') ?? '');
  });
  return urls;
}

afterEach(() => vi.restoreAllMocks());

async function moreMenu(user: UserEvent) {
  await user.click(await screen.findByRole('button', { name: 'More actions' }));
  return screen.findByRole('menu');
}

describe('export', () => {
  it('downloads all keys in the chosen format', async () => {
    const user = userEvent.setup();
    const downloads = captureDownloads();
    renderApp(server().fake);
    await user.click(within(await moreMenu(user)).getByRole('menuitem', { name: 'Export…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export keys' });
    await user.click(within(dialog).getByRole('radio', { name: /^JSON/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(downloads).toEqual(['/api/v3/export?connectionId=c1&type=json&keyPrefix=']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('exports a folder with a fresh single use token when a sign-in is required', async () => {
    const user = userEvent.setup();
    const downloads = captureDownloads();
    const { fake, renewals } = server({ signInRequired: true });
    const store = new SessionStore(undefined);
    store.set({ headerName: 'A', tokens: { bearerToken: 'b0', queryToken: 'used' } });
    renderApp(fake, store);
    await user.pointer({ keys: '[MouseRight]', target: await screen.findByRole('treeitem', { name: /^user/ }) });
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Export folder…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export keys' });
    expect(within(dialog).getByRole('textbox', { name: 'Keys starting with' })).toHaveProperty('value', 'user:');
    await user.click(within(dialog).getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const token = new URL(downloads[0] ?? '', 'http://localhost').searchParams.get('token');
    expect(token).toBe(`q${renewals()}`);
    expect(downloads[0]).toContain('keyPrefix=user%3A');
    // the renewal is the session now
    expect(store.get()?.tokens.bearerToken).toBe(`b${renewals()}`);
  });
});

describe('import', () => {
  it('sends the file and reports what ran and failed', async () => {
    const user = userEvent.setup();
    const { fake, imports } = server();
    renderApp(fake);
    await user.click(within(await moreMenu(user)).getByRole('menuitem', { name: 'Import…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import keys' });
    const importButton = within(dialog).getByRole('button', { name: 'Import' });
    expect(importButton).toHaveProperty('disabled', true);
    const file = new File(['SET a 1\nSET b 2\nNOPE\n'], 'db.redis', { type: 'text/plain' });
    // Mantine's FileInput is a button with a hidden file input
    const input = dialog.querySelector<HTMLInputElement>('input[type=file]');
    if (!input) throw new Error('no file input');
    await user.upload(input, file);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Delete all keys of the database first' }));
    expect(within(dialog).getByText(/also those not in the file/)).toBeDefined();
    await user.click(within(dialog).getByRole('button', { name: 'Delete all and import' }));
    expect(await within(dialog).findByText('2 commands ran, 1 failed.')).toBeDefined();
    expect(within(dialog).getByText('line 3: ERR unknown command')).toBeDefined();

    expect(imports).toHaveLength(1);
    const form = imports[0];
    expect(form?.get('connectionId')).toBe('c1');
    expect(form?.get('clear')).toBe('true');
    expect(await (form?.get('file') as File).text()).toBe('SET a 1\nSET b 2\nNOPE\n');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sends commands pasted as text', async () => {
    const user = userEvent.setup();
    const { fake, imports } = server();
    renderApp(fake);
    await user.click(within(await moreMenu(user)).getByRole('menuitem', { name: 'Import…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import keys' });
    await user.click(within(dialog).getByText('Text'));
    const importButton = within(dialog).getByRole('button', { name: 'Import' });
    expect(importButton).toHaveProperty('disabled', true);
    await user.type(within(dialog).getByRole('textbox', { name: 'Commands' }), 'SET a "x y"');
    await user.click(importButton);
    expect(await within(dialog).findByText('2 commands ran, 1 failed.')).toBeDefined();
    expect(imports[0]?.get('clear')).toBe('false');
    expect(await (imports[0]?.get('file') as File).text()).toBe('SET a "x y"');
  });

  it('deletes all keys first by default with redis.flushOnImport', async () => {
    const user = userEvent.setup();
    const { fake } = server({ flushOnImport: true });
    renderApp(fake);
    await user.click(within(await moreMenu(user)).getByRole('menuitem', { name: 'Import…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import keys' });
    expect(within(dialog).getByRole('checkbox', { name: 'Delete all keys of the database first' })).toHaveProperty(
      'checked',
      true,
    );
  });

  it('is not offered in read-only mode, export is', async () => {
    const user = userEvent.setup();
    renderApp(server({ readOnly: true }).fake);
    const menu = await moreMenu(user);
    expect(within(menu).getByRole('menuitem', { name: 'Export…' })).toBeDefined();
    expect(within(menu).queryByRole('menuitem', { name: 'Import…' })).toBeNull();
  });
});
