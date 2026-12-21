// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AuthStatus, Connection, DatabaseInfo, NewConnectionInput, UiConfig } from '../api/api.gen';
import { json, problem, renderApp, type FakeServer } from '../test/renderApp';

const uiConfig: UiConfig = {
  sidebarWidth: 250,
  locked: false,
  cliHeight: 320,
  cliOpen: false,
  foldingChar: ':',
  jsonViewAsDefault: [],
  binaryAsHex: true,
  maxHashFieldSize: 0,
  readOnly: true,
  defaultSentinelGroup: 'mymaster',
  flushOnImport: false,
};
const local: Connection = {
  id: 'c1',
  label: 'local',
  type: 'standalone',
  host: 'localhost',
  port: 6379,
  db: 0,
  tls: false,
  foldingChar: ':',
};

/** A server without http auth whose connections can be added and removed; redis:6379 has keys in db 0 and 3 */
function connectionServer(initial: Connection[]) {
  const connections = [...initial];
  const added: NewConnectionInput[] = [];
  const server: FakeServer = (request) => {
    const route = `${request.method} ${request.path}`;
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
    if (route === 'GET /api/v3/config') return json(uiConfig);
    if (route === 'GET /api/v3/connections') return json(connections);
    if (route === 'POST /api/v3/connections/detect-databases') {
      const body = request.body as NewConnectionInput;
      if (body.type !== 'standalone' || body.host !== 'redis') return problem(422, 'Cannot connect: ECONNREFUSED');
      const info: DatabaseInfo = {
        server: 'redis:6379',
        databases: [
          { db: 0, keys: 1 },
          { db: 3, keys: 1200 },
        ],
        max: 16,
      };
      return json(info);
    }
    if (route === 'POST /api/v3/connections') {
      const body = request.body as NewConnectionInput;
      if (body.type === 'standalone' && body.host === 'localhost') {
        return problem(409, 'This server and database is already connected');
      }
      added.push(body);
      const connection: Connection = {
        id: `c${connections.length + 1}`,
        type: body.type,
        db: body.type === 'cluster' ? 0 : (body.db ?? 0),
        tls: body.tls !== false,
        foldingChar: ':',
      };
      if (body.label) connection.label = body.label;
      if (body.type === 'standalone') Object.assign(connection, { host: body.host, port: body.port });
      if (body.type === 'cluster') Object.assign(connection, body.nodes[0]);
      connections.push(connection);
      return json(connection, 201);
    }
    const remove = /^DELETE \/api\/v3\/connections\/(.+)$/.exec(route);
    if (remove) {
      const index = connections.findIndex((connection) => connection.id === remove[1]);
      if (index < 0) return problem(404, 'No connection');
      connections.splice(index, 1);
      return { status: 204 };
    }
    return undefined;
  };
  return { server, added, connections };
}

const connectionSelect = () => screen.getByLabelText('Connection', { selector: 'input:not([type=hidden])' });

describe('connections', () => {
  it('finds the databases of a server and adds a connection to one of them, also in read-only mode', async () => {
    const user = userEvent.setup();
    const { server, added } = connectionServer([local]);
    renderApp(server);
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add connection' });

    const host = within(dialog).getByLabelText(/Host/);
    await user.clear(host);
    await user.type(host, 'unknown');
    await user.click(within(dialog).getByRole('button', { name: 'Find databases' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Cannot connect: ECONNREFUSED');

    await user.clear(host);
    await user.type(host, 'redis');
    await user.type(within(dialog).getByLabelText('Name'), 'cache');
    await user.click(within(dialog).getByRole('button', { name: 'Find databases' }));
    await user.click(await within(dialog).findByRole('button', { name: 'db 3' }));
    expect(within(dialog).getByText('(1,200 keys)')).toBeDefined();
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(added).toEqual([
      {
        type: 'standalone',
        host: 'redis',
        port: 6379,
        db: 3,
        label: 'cache',
        tls: false,
      },
    ]);
    // the new connection is selected
    await waitFor(() => expect(connectionSelect()).toHaveProperty('value', 'cache'));
  });

  it('shows the errors of the form and of the server', async () => {
    const user = userEvent.setup();
    const { server, added } = connectionServer([local]);
    renderApp(server);
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add connection' });

    await user.click(within(dialog).getByRole('radio', { name: 'Cluster' }));
    await user.clear(within(dialog).getByLabelText(/Nodes/));
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(within(dialog).getByText('Enter at least one node')).toBeDefined();
    expect(added).toEqual([]);

    await user.click(within(dialog).getByRole('radio', { name: 'Server' }));
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(await within(dialog).findByText('This server and database is already connected')).toBeDefined();
  });

  it('adds a cluster with TLS without the check of the certificates', async () => {
    const user = userEvent.setup();
    const { server, added } = connectionServer([]);
    renderApp(server);
    // no connection yet: the main pane offers to add one
    await user.click(await screen.findByRole('button', { name: 'Add a connection' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add connection' });

    await user.click(within(dialog).getByRole('radio', { name: 'Cluster' }));
    expect(within(dialog).queryByLabelText(/Database/)).toBeNull();
    const nodes = within(dialog).getByLabelText(/Nodes/);
    await user.clear(nodes);
    await user.type(nodes, 'n1:7000, n2:7001');
    await user.click(within(dialog).getByRole('radio', { name: 'System CAs' }));
    await user.click(within(dialog).getByLabelText(/Do not check the certificates/));
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(added).toHaveLength(1));
    expect(added[0]).toEqual({
      type: 'cluster',
      nodes: [
        { host: 'n1', port: 7000 },
        { host: 'n2', port: 7001 },
      ],
      tlsNoValidation: true,
      tls: true,
    });
  });

  it('removes the selected connection after asking', async () => {
    const user = userEvent.setup();
    const other: Connection = { ...local, id: 'c2', label: 'other', db: 1 };
    const { server, connections } = connectionServer([local, other]);
    renderApp(server);
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove connection' });
    expect(dialog.textContent).toMatch(/Remove the connection local \(localhost:6379 db 0\)\?/);

    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(connections.map((connection) => connection.id)).toEqual(['c2']);
    await waitFor(() => expect(connectionSelect()).toHaveProperty('value', 'other'));
  });
});
