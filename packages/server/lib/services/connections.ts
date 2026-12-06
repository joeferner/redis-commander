/**
 * Connections to Redis servers added and removed at runtime.
 */

import config from 'config';
import * as connectionWrapper from '../connections.js';
import type { ConnectionWrapper } from '../connections.js';
import type { ConfigWithConnections, ConnectionConfig, RedisConnection } from '../types.js';
import * as myUtils from '../util.js';

/** the config object, the connections in it can be changed (ALLOW_CONFIG_MUTATIONS, see lib/cli.ts) */
const configWithConnections = config as ConfigWithConnections;

/** saves the connections of the config object (app.saveConfig(), does nothing with the config key "noSave") */
export type SaveConfig = (config: ConfigWithConnections) => Promise<void>;

/** thrown by addConnection() if the server cannot be connected to */
export class ConnectionFailedError extends Error {}

/** the databases of a server */
export interface DatabaseInfo {
  /** type of the connection and host */
  server: string;
  dbs: {
    /** the databases holding keys, number of keys as "keys" line of "info keyspace" */
    used: { dbIndex: string; keys: string | undefined }[];
    /** number of databases of the server, 16 if it cannot be read */
    max: number;
  };
}

/** log line before connecting */
function logConnecting(action: string, connection: ConnectionConfig): void {
  if (connection.sentinels) {
    console.log(`${action} sentinel... `, connection.sentinelName, JSON.stringify(connection.sentinels));
  } else if (connection.clusters) {
    console.log(`${action} cluster... `, JSON.stringify(connection.clusters));
  } else {
    console.log(`${action}... `, connection.host, connection.port);
  }
}

/** the host shown for a connection: socket path, first sentinel or cluster node, or the host */
function hostOf(client: RedisConnection): string | undefined {
  const redisOpt = connectionWrapper.redisOptionsOf(client);
  switch (client.options.type) {
    case 'socket':
      return redisOpt.path;
    case 'sentinel':
      return redisOpt.sentinels?.[0]?.host;
    case 'cluster':
      return client.options.clusters?.[0]?.host;
    default: // standalone
      return redisOpt.host;
  }
}

function disconnectClient(client: RedisConnection): void {
  // the client is disconnected right away, the QUIT may not be sent
  client.quit().catch(() => undefined);
  client.disconnect();
}

/** connects to a new server and adds the connection to the list of connections and to the config.
 *  Throws ConnectionFailedError if the server cannot be connected to.
 *
 *  @return the client of the new connection, undefined if the same server and database is already connected
 */
export async function addConnection(
  redisConnections: ConnectionWrapper,
  newConnection: ConnectionConfig,
  saveConfig: SaveConfig,
): Promise<RedisConnection | undefined> {
  // do not create duplicate connections
  if (redisConnections.containsConnection(newConnection)) {
    return undefined;
  }

  logConnecting('connecting', newConnection);
  const client = myUtils.createRedisClient(newConnection);
  try {
    await new Promise<void>((resolve, reject) => {
      // reject: called on connection errors (ECONNRESET, AUTH failed etc.),
      // errors after the connection is ready are ignored, ioredis reconnects by itself
      redisConnections.setUpConnection(client, reject, resolve);
    });
  } catch (e) {
    const err = e as Error;
    console.log('Invalid Login: ' + String(err));
    // stop reconnecting, this client is not added to the list of connections
    client.disconnect();
    throw new ConnectionFailedError(err.message ? err.message : JSON.stringify(err), { cause: err });
  }

  redisConnections.push(client);
  // written config and current in-memory config may differ
  if (!connectionWrapper.containsConnection(config.get<ConnectionConfig[]>('connections'), newConnection)) {
    configWithConnections.connections.push(newConnection);
  }
  await saveConfig(configWithConnections);
  return client;
}

/** connects to the server (database 0) to read which databases hold keys and the number of databases,
 *  the connection is closed afterwards */
export async function detectDatabases(newConnection: ConnectionConfig): Promise<DatabaseInfo> {
  // database 0 must exist, all higher numbers are optional...
  const connection = { ...newConnection, dbIndex: 0 };
  logConnecting('checking for dbs at', connection);

  const client = myUtils.createRedisClient(connection);
  try {
    await new Promise<void>((resolve, reject) => {
      client.on('error', function (err: Error) {
        console.log('Cannot connect to redis db: ' + err.message);
        reject(new Error(`Error connecting to Redis to get all databases used: ${err.message}`, { cause: err }));
      });
      client.once('ready', () => resolve());
    });

    const [keyspace, databases] = await Promise.allSettled([
      client.call('info', 'keyspace'),
      client.call('config', 'get', 'databases'),
    ]);
    // check which key-spaces aka dbs are holding keys right now
    if (keyspace.status === 'rejected') {
      const reason = keyspace.reason as Error | undefined;
      console.log('Error calling "info" command to get all databases used.', reason ? reason.message : 'unknown error');
      throw reason ?? new Error('Error calling "info" command to get all databases used.');
    }
    const used = String(keyspace.value)
      .split('\n')
      .filter((line) => line.trim().match(/^db\d+:/))
      .map((line) => {
        const parts = line.trim().split(':');
        return {
          dbIndex: (parts[0] ?? '').substring(2),
          keys: parts[1],
        };
      });
    // check number of max dbs allowed (config get databases), defaults to 16
    let max = 16;
    if (databases.status === 'rejected') {
      // ignore errors, often command not allowed for security n stuff
      console.info(
        'Cannot query max number of databases allowed, use default 16 instead: ',
        (databases.reason as Error | undefined)?.message,
      );
    } else if (Array.isArray(databases.value)) {
      max = parseInt(String(databases.value[1]));
    }

    return { server: `${client.options.type} ${hostOf(client)}`, dbs: { used, max } };
  } finally {
    disconnectClient(client);
  }
}

/** closes the connection with this id and removes it from the list of connections and from the config
 *
 *  @return false if there is no connection with this id
 */
export async function removeConnection(
  redisConnections: ConnectionWrapper,
  connectionId: string,
  saveConfig: SaveConfig,
): Promise<boolean> {
  const list = redisConnections.getList();
  const index = list.findIndex((instance) => instance.options.connectionId === connectionId);
  if (index < 0) {
    return false;
  }
  const [connectionToClose] = list.splice(index, 1);
  connectionToClose?.quit().catch((err: unknown) => {
    console.error(`closing connection ${connectionId} failed`, err);
  });

  const connections = config.get<ConnectionConfig[]>('connections');
  const configIndex = connections.findIndex((connection) => connection.connectionId === connectionId);
  if (configIndex < 0) {
    console.log(
      'removeConnection - removeConnectionFromDefaults',
      'Could not remove ' + connectionId + ' from default connections.',
    );
    return true;
  }
  connections.splice(configIndex, 1);
  configWithConnections.connections = connections;
  await saveConfig(configWithConnections);
  return true;
}
