// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AuthStatus, Connection, UiConfig } from './api/api.gen';
import { json, problem, renderApp, type FakeRequest, type FakeServer } from './test/renderApp';

const uiConfig: UiConfig = {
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
const connections: Connection[] = [
  { id: 'c1', label: 'cache', type: 'standalone', host: 'redis', port: 6379, db: 0, tls: false, foldingChar: ':' },
  { id: 'c2', type: 'standalone', host: 'redis', port: 6379, db: 1, tls: false, foldingChar: ':' },
];
/** The input of the connection select (Mantine adds a hidden input with the value) */
const findConnectionSelect = () => screen.findByLabelText('Connection', { selector: 'input:not([type=hidden])' });

const tokens = { bearerToken: 'b1', queryToken: 'q1' };

/**
 * A server with http auth (user admin, password secret; `ssoOnly`: no username and password, only the identity
 * provider) or without; the session header is X-Auth
 */
function server(options: { signInRequired: boolean; ssoOnly?: boolean; config?: Partial<UiConfig> }): FakeServer {
  const signedIn = (request: FakeRequest) =>
    !options.signInRequired || request.headers.get('X-Auth')?.startsWith('Bearer b');
  return (request) => {
    const route = `${request.method} ${request.path}`;
    if (route === 'GET /api/v3/auth/status') {
      const status: AuthStatus = {
        signInRequired: options.signInRequired,
        ssoEnabled: options.ssoOnly ?? false,
        passwordSignInEnabled: options.signInRequired && !options.ssoOnly,
        authenticated: false,
        sessionHeader: 'X-Auth',
      };
      return json(status);
    }
    if (route === 'POST /api/v3/auth/signin') {
      const body = request.body as { username: string; password: string };
      return !options.ssoOnly && body.username === 'admin' && body.password === 'secret'
        ? json(tokens)
        : problem(401, 'Wrong username or password');
    }
    if (route === 'POST /api/v3/auth/sso') {
      const body = request.body as { accessToken: string };
      return body.accessToken === 'idp-token'
        ? json(tokens)
        : problem(401, 'SSO token invalid, expired or already used');
    }
    if (!signedIn(request)) return problem(401, 'Unauthorized');
    if (route === 'POST /api/v3/auth/token') return json({ bearerToken: 'b2', queryToken: 'q2' });
    if (route === 'GET /api/v3/config') return json({ ...uiConfig, ...options.config });
    if (route === 'GET /api/v3/connections') return json(connections);
    if (route === 'GET /api/v3/commands') return json(['PING']);
    if (route === 'POST /api/v3/exec') return json({ type: 'string', value: 'PONG', valueEncoding: 'utf8' });
    return undefined;
  };
}

describe('App', () => {
  it('shows the shell without http auth, with the first connection selected', async () => {
    renderApp(server({ signInRequired: false }));
    expect(await findConnectionSelect()).toHaveProperty('value', 'cache');
    expect(await screen.findByRole('tree', { name: 'Keys of cache' })).toBeDefined();
    expect(screen.queryByText('Read-only')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('shows the read-only mode', async () => {
    renderApp(server({ signInRequired: false, config: { readOnly: true } }));
    expect(await screen.findByText('Read-only')).toBeDefined();
  });

  it('signs in and sends the session token in the header of the auth status', async () => {
    const user = userEvent.setup();
    const { requests, store } = renderApp(server({ signInRequired: true }));

    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong username or password');

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await findConnectionSelect()).toBeDefined();

    const connectionsRequest = requests.find((request) => request.path === '/api/v3/connections');
    expect(connectionsRequest?.headers.get('X-Auth')).toMatch(/^Bearer b[12]$/);
    // renewed at the start of the session
    await waitFor(() => expect(store.get()?.tokens.bearerToken).toBe('b2'));
    expect(store.get()?.headerName).toBe('X-Auth');
  });

  it('signs in with the token of the identity provider once (SSO)', async () => {
    const { requests, store } = renderApp(server({ signInRequired: true }), undefined, 'idp-token');
    expect(await findConnectionSelect()).toBeDefined();
    expect(store.get()?.headerName).toBe('X-Auth');
    expect(requests.filter((request) => request.path === '/api/v3/auth/sso')).toHaveLength(1);
    // the session expires: the used token is not sent again
    store.clear();
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(requests.filter((request) => request.path === '/api/v3/auth/sso')).toHaveLength(1);
  });

  it('shows why the token of the identity provider was refused, the sign-in with password stays', async () => {
    const user = userEvent.setup();
    renderApp(server({ signInRequired: true }), undefined, 'used-token');
    expect((await screen.findByRole('alert')).textContent).toContain('The sign-in with your identity provider failed');
    expect(screen.getByRole('alert').textContent).toContain('already used');
    await user.type(screen.getByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await findConnectionSelect()).toBeDefined();
  });

  it('shows no username and password with SSO only, signs in with the token of the identity provider', async () => {
    const { store } = renderApp(server({ signInRequired: true, ssoOnly: true }), undefined, 'idp-token');
    expect(await findConnectionSelect()).toBeDefined();
    store.clear();
    expect(await screen.findByText(/uses single sign-on/)).toBeDefined();
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });

  it('shows why the token of the identity provider was refused with SSO only', async () => {
    renderApp(server({ signInRequired: true, ssoOnly: true }), undefined, 'used-token');
    expect((await screen.findByRole('alert')).textContent).toContain('The sign-in with your identity provider failed');
    expect(screen.getByText(/uses single sign-on/)).toBeDefined();
    expect(screen.queryByLabelText('Username')).toBeNull();
  });

  it('shows the sign-in again when the session expired', async () => {
    const { store } = renderApp(server({ signInRequired: true }));
    store.set({ headerName: 'X-Auth', tokens: { bearerToken: 'expired', queryToken: 'q' } });
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeDefined();
    expect(store.get()).toBeNull();
  });

  it('signs out', async () => {
    const user = userEvent.setup();
    const { store } = renderApp(server({ signInRequired: true }));
    store.set({ headerName: 'X-Auth', tokens });
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeDefined();
    expect(store.get()).toBeNull();
  });

  it('tells when the server is not reachable and tries again', async () => {
    const user = userEvent.setup();
    let reachable = false;
    renderApp((request) => (reachable ? server({ signInRequired: false })(request) : { status: 0 }));
    expect(await screen.findByText('The server is not reachable')).toBeDefined();
    reachable = true;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await findConnectionSelect()).toBeDefined();
  });

  it('resizes the key tree and the CLI with the keyboard', async () => {
    const user = userEvent.setup();
    renderApp(server({ signInRequired: false }));
    const tree = await screen.findByRole('separator', { name: 'Width of the key tree' });
    tree.focus();
    await user.keyboard('{ArrowRight}{Shift>}{ArrowRight}{/Shift}');
    expect(tree.getAttribute('aria-valuenow')).toBe('310');

    expect(screen.queryByRole('separator', { name: 'Height of the CLI' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /CLI/ }));
    const cli = screen.getByRole('separator', { name: 'Height of the CLI' });
    cli.focus();
    // the CLI is at the bottom: up makes it higher
    await user.keyboard('{ArrowUp}');
    expect(cli.getAttribute('aria-valuenow')).toBe('330');
  });

  it('shows the command line of the collapsed CLI, a command opens it unless ui.locked', async () => {
    const user = userEvent.setup();
    const view = renderApp(server({ signInRequired: false }));
    const input = await screen.findByRole('textbox', { name: 'Command' });
    const bar = screen.getByRole('button', { name: /CLI/ });
    expect(bar).toHaveProperty('ariaExpanded', 'false');
    expect(screen.getByRole('log', { hidden: true }).hidden).toBe(true);
    await user.type(input, 'PING{Enter}');
    expect(bar).toHaveProperty('ariaExpanded', 'true');
    expect(await screen.findByText('"PONG"')).toBeDefined();
    view.unmount();

    renderApp(server({ signInRequired: false, config: { locked: true } }));
    await user.type(await screen.findByRole('textbox', { name: 'Command' }), 'PING{Enter}');
    expect(screen.getByRole('button', { name: /CLI/ })).toHaveProperty('ariaExpanded', 'false');
  });
});
