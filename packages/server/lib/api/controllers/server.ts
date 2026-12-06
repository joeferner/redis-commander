// The Redis servers: info of all connections or one, the nodes of a cluster, and the commands for the autocomplete of
// the CLI. Replaces GET /apiv2/server/info, /apiv2/server/:connectionId/info, /apiv2/server/:connectionId/cluster/nodes
// and /apiv2/redisCommands.

import { CovenixError, Description, Get, Params, Returns, ReturnsProblem, Route, Summary, Tags } from 'covenix';
import { z } from 'zod';
import type { ConnectionWrapper } from '../../connections.js';
import { commandNames } from '../../services/exec.js';
import * as serverService from '../../services/server.js';
import type { RedisConnection } from '../../types.js';
import { errorMessage } from '../../util.js';
import { ConnectionOfPath, ReadOnlyMode, RedisConnections } from '../params.js';
import { ClusterNode, ConnectionId, ServerInfo } from '../schemas/index.js';
import { Authenticated } from '../security.js';

const ConnectionIdParams = z.object({ connectionId: ConnectionId });

/** the info of the server of a connection, never throws: a server that cannot be queried is marked unavailable */
async function serverInfo(connection: RedisConnection): Promise<ServerInfo> {
  const result: ServerInfo = { connectionId: connection.options.connectionId, available: true, sections: [] };
  if (connection.label) result.label = connection.label;
  try {
    const info = await serverService.readServerInfo(connection);
    result.sections = info.sections;
    if (info.cluster) result.cluster = info.cluster;
  } catch (err) {
    console.error(`Error reading the info of ${result.connectionId}`, err);
    result.available = false;
    result.error = errorMessage(err);
  }
  return result;
}

/** an integer field of "cluster nodes", 0 if missing */
function int(value: string | undefined): number {
  const num = Number(value);
  return Number.isInteger(num) ? num : 0;
}

// method names are the operationIds, unique in the API
@Route('')
@Tags('server')
@Authenticated()
export class ServerController {
  @Get('servers')
  @Summary('Info of the servers of all connections')
  @Description('A server that cannot be queried is in the list with available false and the error.')
  @Returns(200, z.array(ServerInfo))
  listServerInfos(@RedisConnections() connections: ConnectionWrapper): Promise<ServerInfo[]> {
    return Promise.all(connections.getList().map(serverInfo));
  }

  @Get('servers/{connectionId}')
  @Summary('Info of the server of a connection')
  @Params(ConnectionIdParams)
  @Returns(200, ServerInfo)
  @ReturnsProblem(404, { description: 'No connection with this id' })
  getServerInfo(@ConnectionOfPath() connection: RedisConnection): Promise<ServerInfo> {
    return serverInfo(connection);
  }

  @Get('servers/{connectionId}/cluster-nodes')
  @Summary('Nodes of the cluster of a connection')
  @Params(ConnectionIdParams)
  @Returns(200, z.array(ClusterNode))
  @ReturnsProblem(404, { description: 'No connection with this id' })
  @ReturnsProblem(409, { description: 'Not a cluster, or the nodes cannot be read' })
  async listClusterNodes(@ConnectionOfPath() connection: RedisConnection): Promise<ClusterNode[]> {
    let nodes;
    try {
      nodes = await serverService.getClusterNodes(connection);
    } catch (err) {
      throw new CovenixError(409, `Cannot read the cluster nodes: ${errorMessage(err)}`);
    }
    return nodes.map((node) => {
      const result: ClusterNode = {
        id: node.id ?? '',
        address: node.node ?? '',
        flags: (node.flags ?? '').split(',').filter(Boolean),
        pingSent: int(node.pingSent),
        pongReceived: int(node.pongReceived),
        configEpoch: int(node.configEpoch),
        linkState: node.linkState ?? '',
        slots: node.slots.split(' ').filter(Boolean),
      };
      if (node.primaryMaster && node.primaryMaster !== '-') result.master = node.primaryMaster;
      return result;
    });
  }

  @Get('commands')
  @Summary('Redis commands for the autocomplete of the CLI')
  @Description('Command with its arguments, e.g. "GET key". Read commands only in read-only mode.')
  @Returns(200, z.array(z.string()))
  listCommands(@ReadOnlyMode() readOnly: boolean): string[] {
    return [...commandNames(readOnly)];
  }
}
