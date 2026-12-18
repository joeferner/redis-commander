import config from 'config';
import { Redis, type RedisOptions } from 'ioredis';
import * as myUtils from './util.js';
import type { ConnectionConfig, RedisConnection, ServerAddress } from './types.js';

/**
 * The fields isSameConnection() compares: of a connection config (dbIndex, sentinelName) or of the options
 * of an ioredis client (db, name).
 */
export interface ConnectionIdentity {
  host?: string | undefined;
  port?: number | undefined;
  path?: string | undefined;
  dbIndex?: number | undefined;
  db?: number | undefined;
  name?: string | undefined;
  sentinelName?: string | undefined;
  sentinels?: Partial<ServerAddress>[] | null | undefined;
  clusters?: ServerAddress[] | undefined;
  isCluster?: boolean | undefined;
}

/** a connection as shown in the UI (tree view, import/export connection drop-down) */
export interface ConnectionInfoForUI {
  label: string | undefined;
  conId: string;
  foldingChar: string;
  options: {
    db: number | string | undefined;
    type?: string;
    host?: string | undefined;
    port?: number | string | undefined;
  };
}

let wrapper: ConnectionWrapper | undefined;

function setConnectionList(conList: RedisConnection[]): ConnectionWrapper {
  wrapper = new ConnectionWrapper(conList);
  return wrapper;
}

function getConnectionWrapper(): ConnectionWrapper | undefined {
  return wrapper;
}

/** check if a given connection object is already part of the connections list given as
 *  first parameter, the object found is returned or undefined otherwise.
 *  For comparison of the connection objects the isSameConnection method is used.
 *
 *  @param connections list of connections
 *  @param object connection object to search in list
 *  @return the connection found or undefined
 */
function findConnection(connections: ConnectionConfig[], object: ConnectionConfig): ConnectionConfig | undefined {
  return connections.find(function (element) {
    return ConnectionWrapper.isSameConnection(element, object);
  });
}

/** check if a given connection object is already part of the connections list given as
 *  first parameter.
 *  For comparison of the connection objects the isSameConnection method is used.
 *
 *  @param connections list of connections
 *  @param object connection object to search in list
 *  @return true if this connection is found.
 */
function containsConnection(connections: ConnectionConfig[], object: ConnectionConfig): boolean {
  return connections.some(function (element) {
    return ConnectionWrapper.isSameConnection(element, object);
  });
}

/** Replace one object from connection list with another object.
 *  The list is search and the first object found matching oldObject is removed and
 *  replace with newObject. For comparison of the connection objects the isSameConnection method is used.
 *
 *  This method changes the list as parameter.
 *
 *  @param connections list of connections
 *  @param oldObject connection object to search in list to remove
 *  @param newObject new connection object to add to list instead of old one.
 */
function replaceConnection(
  connections: ConnectionConfig[],
  oldObject: ConnectionConfig,
  newObject: ConnectionConfig,
): void {
  const idx = connections.findIndex(function (element) {
    return ConnectionWrapper.isSameConnection(element, oldObject);
  });
  if (idx >= 0) connections.splice(idx, 1, newObject);
}

/** the options of an ioredis client that only standalone and sentinel clients have, empty for cluster clients */
function redisOptionsOf(connection: RedisConnection): RedisOptions {
  return connection instanceof Redis ? connection.options : {};
}

/** true if both entries have the same host (case-insensitive) and port */
function isSameAddress(a: Partial<ServerAddress>, b: Partial<ServerAddress>): boolean {
  return a.host?.toLowerCase() === b.host?.toLowerCase() && a.port == b.port;
}

/**
 * What to do with a standalone connection after "info cluster": 'switch' to a cluster client if the server has cluster
 * mode enabled; 'keep-db' if it has but the connection uses another database than 0, which a cluster does not have
 * (e.g. Dragonfly reports cluster_enabled:1 and still supports SELECT, #606); 'none' without cluster mode
 */
function clusterAutoDetection(infoCluster: string, db: number): 'switch' | 'keep-db' | 'none' {
  if (infoCluster.match(/cluster_enabled:(\d)/)?.[1] !== '1') return 'none';
  return db === 0 ? 'switch' : 'keep-db';
}

/** true if the db of element (dbIndex of a config item, db of ioredis client options) is the dbIndex of object */
function isSameDb(element: ConnectionIdentity, object: ConnectionIdentity): boolean {
  return (
    (typeof element.dbIndex !== 'undefined' && element.dbIndex == object.dbIndex) ||
    (typeof element.db !== 'undefined' && element.db == object.dbIndex)
  );
}

class ConnectionWrapper {
  redisConnections: RedisConnection[];

  constructor(conList: RedisConnection[]) {
    this.redisConnections = conList;
  }

  getList(): RedisConnection[] {
    return this.redisConnections;
  }

  push(...items: RedisConnection[]): void {
    this.redisConnections.push(...items);
  }

  /** find the given connectionId within the array of all connections already we now
   *  @param connId connectionId to search in list
   *  @return the connection with this connectionId or undefined
   */
  findByConnectionId(connId: string): RedisConnection | undefined {
    return this.redisConnections.find((connection) => {
      return connection.options.connectionId === connId;
    });
  }

  /** check if a given connection object is already part of the connections list.
   *  For comparison of the connection objects the isSameConnection method is used.
   *
   *  @param object connection object to search in list
   *  @return true if this connection is found.
   */
  containsConnection(object: ConnectionConfig): boolean {
    return this.redisConnections.some(function (element) {
      return ConnectionWrapper.isSameConnection(element.options, object);
    });
  }

  /** This method compares two redis connection objects if they refer to the same server connection.
   *  Only fields needed to create the network/socket connection are compared.
   *
   *  Compared are the following fields only:
   *  <ul>
   *    <li> db or dbIndex </li>
   *    <li> sentinels list - at least one host:port entry must match together with the sentinelName </li>
   *    <li> clusters list  - at least one host:port entry must match </li>
   *    <li> host and port </li>
   *    <li> path </li>
   *  </ul>
   *  Not compared are the following fields like: password, tls, connectionName, label, connectionId
   *
   *  @param element first connection object for comparison (config item or ioredis client options)
   *  @param object second connection object for comparison (config item)
   *  @return true if same connection is found
   */
  static isSameConnection(element: ConnectionIdentity, object: ConnectionIdentity): boolean {
    if (Array.isArray(object.clusters) && object.clusters.length > 0) {
      // clusters list may not contain ALL cluster nodes, only some
      // now check booth lists to check if there is AT LEAST on matching hostname/ip
      // => it must be the same connection then
      const elementClusters = element.clusters;
      if (Array.isArray(elementClusters) && elementClusters.length > 0) {
        const found = object.clusters.some((oItem) =>
          elementClusters.some((eItem) => isSameAddress(oItem, eItem) && isSameDb(element, object)),
        );
        if (found) return true;
      }
      // second try - if host and isCluster is set this one might be converted to clusters[] right now
      // check base connections without cluster for same host/port
      return object.isCluster === true && element.host === object.host && element.port === object.port;
    } else if (Array.isArray(object.sentinels) && object.sentinels.length > 0) {
      // sentinel comparison is similar to cluster one except it has additional important name property
      // sentinels list may not contain ALL sentinels, only some
      // now check booth lists to check if there is AT LEAST on matching hostname/ip
      // => it must be the same connection then
      const elementSentinels = element.sentinels;
      if (Array.isArray(elementSentinels) && elementSentinels.length > 0) {
        // our config names it "sentinelName", ioredis stores it at more general "name" properties
        // attribute used depends on if this is a config item or an existing redis client;
        // without a name the default sentinel group is used (as by createRedisClient())
        const oName = myUtils.getRedisSentinelGroupName(object.sentinelName || object.name);
        const eName = myUtils.getRedisSentinelGroupName(element.sentinelName || element.name);
        if (eName.toLowerCase() === oName.toLowerCase()) {
          return object.sentinels.some((oItem) =>
            elementSentinels.some((eItem) => isSameAddress(oItem, eItem) && isSameDb(element, object)),
          );
        }
      }
      return false;
    } else if (object.host) {
      // dbIndex for configuration item
      // db for ioredis client options object
      return element.host === object.host && element.port == object.port && isSameDb(element, object);
    } else if (object.path && element.path === object.path) {
      return isSameDb(element, object);
    }
    return false;
  }

  /** this function converts all connections to new objects to display at the UI visible to users.
   *  This method takes care of special all the different kind of connections (socket, sentinel, ...)
   *  and all the different attributes needed to describe them and creates an object usable to display
   *  this information in a common way to not duplicate all this if-then decisions client-side (e.g. treeview,
   *  import/export connection drop-down).
   *
   *  @return new objects usable to display to users
   */
  convertConnectionsInfoForUI(): ConnectionInfoForUI[] {
    return this.redisConnections.map((connection) => {
      const opt = connection.options;
      const redisOpt = redisOptionsOf(connection);
      const retObj: ConnectionInfoForUI = {
        label: connection.label,
        conId: opt.connectionId,
        foldingChar: opt.foldingChar,
        options: {
          db: opt.db,
        },
      };
      if (opt.type === 'socket') {
        retObj.options.type = 'Socket';
        retObj.options.host = 'UnixSocket';
        retObj.options.port = '-';
      } else if (opt.type === 'sentinel') {
        retObj.options.type = 'Sentinel';
        retObj.options.host = redisOpt.sentinels?.[0]?.host;
        retObj.options.port = redisOpt.sentinels?.[0]?.port;
        retObj.options.db = `${redisOpt.name}-${opt.db}`;
      } else if (opt.type === 'cluster') {
        retObj.options.type = 'Cluster';
        retObj.options.host = opt.clusters?.[0]?.host;
        retObj.options.port = opt.clusters?.[0]?.port;
      } else {
        retObj.options.type = 'Standalone';
        retObj.options.host = redisOpt.host;
        retObj.options.port = redisOpt.port;
      }
      return retObj;
    });
  }

  setUpConnection(redisConnection: RedisConnection, errCb?: (err: Error) => void, readyCb?: () => void): void {
    redisConnection.on('error', function (err: Error) {
      console.error(`setUpConnection (${redisConnection.options.connectionId}) Redis error`, err.stack);
      if (typeof errCb === 'function') errCb(err);
    });
    redisConnection.on('end', function () {
      console.log(`connection (${redisConnection.options.connectionId}) closed. Attempting to Reconnect...`);
    });
    redisConnection.once('connect', () => this._connectToDB(redisConnection));
    if (typeof readyCb === 'function') {
      redisConnection.once('ready', readyCb);
    }
  }

  _connectToDB(redisConnection: RedisConnection): void {
    const opt = redisConnection.options;
    const redisOpt = redisOptionsOf(redisConnection);

    Promise.allSettled([
      redisConnection.call('command'),
      redisConnection.call('module', ['list']),
      opt.type === 'standalone' ? redisConnection.call('info', ['cluster']) : null,
    ])
      .then((p) => {
        // list of all commands the server knows...
        if (p[0].status === 'fulfilled' && Array.isArray(p[0].value)) {
          const extraROCmds = config.get<string[]>('redis.extraAllowedReadOnlyCommands');
          const commands = (p[0].value as unknown[]).filter(
            (item): item is unknown[] => Array.isArray(item) && item.length > 0,
          );
          const isReadOnly = (item: unknown[]): boolean => {
            const flags = item[2];
            return (
              ((Array.isArray(flags) || typeof flags === 'string') && flags.includes('readonly')) ||
              extraROCmds.includes(String(item[0]))
            );
          };
          opt.commandList = {
            all: commands.map((item) => String(item[0]).toLowerCase()),
            ro: commands
              .filter((item) => item.length > 2 && isReadOnly(item))
              .map((item) => String(item[0]).toLowerCase()),
          };
        } else {
          console.log(
            `redis command "command" not supported, cannot build dynamic command list for ${opt.connectionId}`,
          );
          if (config.get<boolean>('redis.readOnly')) {
            console.warn(
              `Attention - read-only mode for ${opt.connectionId} uses the built-in list of read-only commands ` +
                'as the server does not list its commands, commands of newer servers or modules may be refused',
            );
          }
        }

        // list of all modules installed
        if (p[1].status === 'fulfilled' && Array.isArray(p[1].value)) {
          opt.moduleList = (p[1].value as unknown[])
            .filter((m): m is unknown[] => Array.isArray(m))
            .map((m) => ({ [String(m[0])]: m[1], [String(m[2])]: m[3] }));
        } else {
          console.log(
            `redis command "module" not supported, cannot build dynamic list of modules installed for ${opt.connectionId}`,
          );
        }

        // check if it is a standalone or cluster setup if not started as explicit cluster (auto-detect)
        if (p[2].status === 'fulfilled' && typeof p[2].value === 'string') {
          const decision = clusterAutoDetection(p[2].value, redisOpt.db ?? 0);
          if (decision === 'keep-db') {
            console.log(
              `${opt.connectionId} reports cluster mode but uses Redis DB #${redisOpt.db}, stays a standalone connection (a cluster only has DB 0)`,
            );
          } else if (decision === 'switch') {
            console.log(`Auto-detected active cluster on ${opt.connectionId}, reconnect with cluster mode`);
            const newConnection: ConnectionConfig = {
              isCluster: true,
              host: redisOpt.host,
              port: redisOpt.port,
              username: redisOpt.username,
              password: redisOpt.password,
              foldingChar: opt.foldingChar,
              label: redisConnection.label,
              connectionName: redisOpt.connectionName,
              tls: opt.tls,
              clusterNoTlsValidation: !!opt.clusterNoTlsValidation,
            };
            redisConnection.disconnect();
            const client = myUtils.createRedisClient(newConnection);
            const idx = this.redisConnections.indexOf(redisConnection);
            if (idx >= 0) this.redisConnections[idx] = client;
            this.setUpConnection(client);
          }
        }
        // must exclude "null" as this promise is optional, only for standalone server
        else if (!(p[2].status === 'fulfilled' && p[2].value === null)) {
          console.log(`Redis "info cluster" not supported, cannot auto-detect cluster mode on ${opt.connectionId}`);
        }
      })
      .catch((err: unknown) => {
        console.error(`cannot read the commands and modules of ${opt.connectionId}`, err);
      });

    let hostPort;
    switch (opt.type) {
      case 'sentinel':
        hostPort = `sentinel ${redisOpt.sentinels?.[0]?.host}:${redisOpt.sentinels?.[0]?.port}:${redisOpt.name}`;
        break;
      case 'cluster':
        hostPort = `cluster ${opt.clusters?.[0]?.host}:${opt.clusters?.[0]?.port}`;
        break;
      default:
        hostPort = redisOpt.path ? redisOpt.path : `${redisOpt.host}:${redisOpt.port}`;
    }
    console.log(`Redis Connection ${hostPort}${opt.tls ? ' with TLS' : ''} using Redis DB #${opt.db}`);
  }
}

export {
  redisOptionsOf,
  clusterAutoDetection,
  getConnectionWrapper,
  setConnectionList,
  findConnection,
  containsConnection,
  replaceConnection,
  ConnectionWrapper,
};
