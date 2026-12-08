// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ClusterNode, Connection, ServerInfo } from '../api/api.gen';
import { json, renderWithServer, type FakeServer } from '../test/renderApp';
import { ServerInfoView } from './ServerInfoView';
import { INFO } from './testInfo';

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

function server(info: ServerInfo, nodes: ClusterNode[] = []): FakeServer {
  return (request) => {
    if (request.path === '/api/v3/servers/c1') return json(info);
    if (request.path === '/api/v3/servers/c1/cluster-nodes') return json(nodes);
    return undefined;
  };
}

describe('ServerInfoView', () => {
  it('shows the main figures and the sections, filtered', async () => {
    const user = userEvent.setup();
    renderWithServer(<ServerInfoView connection={connection} />, server(INFO));
    const tiles = await screen.findByRole('region', { name: 'Summary' });
    expect(within(tiles).getByText('7.2.4')).toBeDefined();
    expect(within(tiles).getByText('75.0 %')).toBeDefined();
    // the section "Server" is open at the start
    expect(within(screen.getByRole('table', { name: 'Server' })).getByText('redis_mode')).toBeDefined();

    await user.type(screen.getByRole('textbox', { name: 'Filter the fields' }), 'hits');
    const stats = await screen.findByRole('table', { name: 'Stats' });
    expect(
      within(stats)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['keyspace_hits75']);
    expect(screen.queryByRole('table', { name: 'Server' })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Filter the fields' }), 'zzz');
    expect(screen.getByText('No field matches.')).toBeDefined();
  });

  it('tells when the server cannot be queried', async () => {
    renderWithServer(
      <ServerInfoView connection={connection} />,
      server({ connectionId: 'c1', available: false, error: 'connect ECONNREFUSED', sections: [] }),
    );
    expect(await screen.findByText('connect ECONNREFUSED')).toBeDefined();
  });

  it('shows the nodes of a cluster', async () => {
    const user = userEvent.setup();
    const node = (id: string, flags: string[], slots: string[], master?: string): ClusterNode => ({
      id,
      address: `10.0.0.${id.length}:6379@16379`,
      flags,
      ...(master && { master }),
      pingSent: 0,
      pongReceived: 0,
      configEpoch: 1,
      linkState: 'connected',
      slots,
    });
    const info: ServerInfo = { ...INFO, cluster: [{ key: 'cluster_state', value: 'ok' }] };
    renderWithServer(
      <ServerInfoView connection={connection} />,
      server(info, [
        node('aaaaaaaaaaaa', ['myself', 'master'], ['0-16383']),
        node('bbbbbbbbbbbbbbbb', ['slave'], [], 'aaaa'),
      ]),
    );
    const table = await screen.findByRole('table', { name: 'Cluster nodes' });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => row.textContent);
    expect(rows).toEqual([
      'AddressRoleSlotsLinkId',
      '10.0.0.12:6379myselfmaster0-16383connectedaaaaaaaa',
      '10.0.0.16:6379slave–connectedbbbbbbbb',
    ]);
    await user.click(screen.getByRole('button', { name: /^Cluster info/ }));
    expect(within(await screen.findByRole('table', { name: 'Cluster info' })).getByText('cluster_state')).toBeDefined();
  });
});
