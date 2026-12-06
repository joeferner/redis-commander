// The Redis connections of Redis Commander: list, add, detect the databases of a server, remove. Replaces
// GET /connections, POST /login, POST /login/detectDb and POST /logout/:connectionId.
//
// Not rejected in read-only mode, like the legacy routes: adding and removing connections changes no data in Redis.

import type { ConnectionOptions } from 'tls';
import {
  Body,
  BodyParam,
  CovenixError,
  Delete,
  Description,
  Get,
  HttpResponse,
  Param,
  Params,
  Post,
  Returns,
  ReturnsProblem,
  Route,
  Summary,
  Tags,
} from 'covenix';
import { z } from 'zod';
import { redisOptionsOf, type ConnectionWrapper } from '../../connections.js';
import * as connectionService from '../../services/connections.js';
import type { ConnectionConfig, RedisConnection, ServerAddress as ServerAddressConfig } from '../../types.js';
import { errorMessage, getRedisSentinelGroupName } from '../../util.js';
import { RedisConnections, SaveConnections } from '../params.js';
import { Connection, ConnectionId, DatabaseInfo, NewConnection, type TlsSettings } from '../schemas/index.js';
import { Authenticated } from '../security.js';

/** the TLS options of the config: undefined for no TLS, true for TLS with the defaults */
function tlsConfig(tls: boolean | TlsSettings): boolean | ConnectionOptions | undefined {
  if (typeof tls === 'boolean') return tls || undefined;
  const options: ConnectionOptions = {};
  if (tls.ca) options.ca = tls.ca;
  if (tls.cert) options.cert = tls.cert;
  if (tls.key) options.key = tls.key;
  if (tls.servername) options.servername = tls.servername;
  return options;
}

/** server addresses of the config: hosts in lower case, sorted (the same servers are recognized as one connection) */
function serverList(addresses: { host: string; port: number }[]): ServerAddressConfig[] {
  return addresses
    .map(({ host, port }) => ({ host: host.toLowerCase(), port }))
    .sort((a, b) => (a.host === b.host ? a.port - b.port : a.host < b.host ? -1 : 1));
}

/** the connection config of a new connection of the API */
export function connectionConfig(connection: NewConnection): ConnectionConfig {
  const config: ConnectionConfig = {
    label: connection.label,
    username: connection.username || null,
    password: connection.password || undefined,
    tls: tlsConfig(connection.tls),
  };
  switch (connection.type) {
    case 'standalone':
      return { ...config, host: connection.host, port: connection.port, dbIndex: connection.db };
    case 'socket':
      return { ...config, path: connection.path, dbIndex: connection.db };
    case 'sentinel':
      return {
        ...config,
        sentinels: serverList(connection.sentinels),
        sentinelName: getRedisSentinelGroupName(connection.sentinelName),
        sentinelPassword: connection.sentinelPassword || undefined,
        sentinelTLS: tlsConfig(connection.sentinelTls),
        dbIndex: connection.db,
      };
    case 'cluster':
      return {
        ...config,
        clusters: serverList(connection.nodes),
        clusterNoTlsValidation: connection.tlsNoValidation,
      };
  }
}

/** a connection of the app as the API returns it */
export function connectionOf(client: RedisConnection): Connection {
  const opt = client.options;
  const redisOpt = redisOptionsOf(client);
  const connection: Connection = {
    id: opt.connectionId,
    type: opt.type,
    db: opt.db ?? 0,
    tls: !!opt.tls,
    foldingChar: opt.foldingChar,
  };
  if (client.label) connection.label = client.label;
  switch (opt.type) {
    case 'socket':
      if (redisOpt.path) connection.path = redisOpt.path;
      break;
    case 'sentinel':
      if (redisOpt.sentinels?.[0]?.host) connection.host = redisOpt.sentinels[0].host;
      if (redisOpt.sentinels?.[0]?.port) connection.port = redisOpt.sentinels[0].port;
      if (redisOpt.name) connection.sentinelName = redisOpt.name;
      break;
    case 'cluster':
      if (opt.clusters?.[0]) {
        connection.host = opt.clusters[0].host;
        connection.port = opt.clusters[0].port;
      }
      break;
    default:
      if (redisOpt.host) connection.host = redisOpt.host;
      if (redisOpt.port) connection.port = redisOpt.port;
  }
  return connection;
}

// method names are the operationIds, unique in the API
// TODO: covenix does not detect duplicates yet: https://github.com/joeferner/covenix/issues/61
@Route('connections')
@Tags('connections')
@Authenticated()
export class ConnectionsController {
  @Get('')
  @Summary('List the connections')
  @Returns(200, z.array(Connection))
  listConnections(@RedisConnections() connections: ConnectionWrapper): Connection[] {
    return connections.getList().map(connectionOf);
  }

  @Post('')
  @Summary('Add a connection')
  @Description(
    'Connects to the server and adds the connection; it is saved in the config unless "noSave" is set. ' +
      'The password is not returned.',
  )
  @Body(NewConnection)
  @Returns(201, Connection)
  @ReturnsProblem(409, { description: 'The server and database is already connected' })
  @ReturnsProblem(422, { description: 'Invalid request, or the server cannot be connected to' })
  async addConnection(
    @BodyParam() body: NewConnection,
    @RedisConnections() connections: ConnectionWrapper,
    @SaveConnections() saveConfig: connectionService.SaveConfig,
  ): Promise<HttpResponse<Connection>> {
    let client;
    try {
      client = await connectionService.addConnection(connections, connectionConfig(body), saveConfig);
    } catch (e) {
      if (!(e instanceof connectionService.ConnectionFailedError)) throw e;
      throw new CovenixError(422, `Cannot connect: ${e.message}`);
    }
    if (!client) throw new CovenixError(409, 'This server and database is already connected');
    return new HttpResponse(connectionOf(client), { status: 201 });
  }

  @Post('detect-databases')
  @Summary('Detect the databases of a server')
  @Description(
    'Connects to database 0 of the server to read the databases holding keys and the number of databases. ' +
      'Adds no connection.',
  )
  @Body(NewConnection)
  @Returns(200, DatabaseInfo)
  @ReturnsProblem(422, { description: 'Invalid request, or the server cannot be connected to' })
  async detectDatabases(@BodyParam() body: NewConnection): Promise<DatabaseInfo> {
    let info;
    try {
      info = await connectionService.detectDatabases(connectionConfig(body));
    } catch (e) {
      throw new CovenixError(422, `Cannot connect: ${errorMessage(e)}`);
    }
    return {
      server: info.server,
      databases: info.dbs.used.map(({ dbIndex, keys }) => ({
        db: Number(dbIndex),
        keys: Number(/keys=(\d+)/.exec(keys ?? '')?.[1] ?? 0),
      })),
      max: info.dbs.max,
    };
  }

  @Delete('{connectionId}')
  @Summary('Remove a connection')
  @Description('Closes the connection and removes it from the saved config.')
  @Params(z.object({ connectionId: ConnectionId }))
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id' })
  async removeConnection(
    @Param('connectionId') connectionId: string,
    @RedisConnections() connections: ConnectionWrapper,
    @SaveConnections() saveConfig: connectionService.SaveConfig,
  ): Promise<void> {
    if (!(await connectionService.removeConnection(connections, connectionId, saveConfig))) {
      throw new CovenixError(404, `No connection ${connectionId}`);
    }
  }
}
