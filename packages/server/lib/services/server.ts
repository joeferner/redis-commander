/**
 * Information about the Redis servers: "info", "cluster info" and "cluster nodes".
 */

import inflection from 'inflection';
import { redisOptionsOf } from '../connections.js';
import type { RedisConnection } from '../types.js';
import { errorMessage } from '../util.js';
import { logged } from './logged.js';

/** a line of "info" or "cluster info" */
export interface InfoEntry {
  key: string;
  value: string;
}

/** the info of a server */
export interface ServerInfo {
  label: string | undefined;
  host: string | undefined;
  port: number | undefined;
  db: number | undefined;
  connectionId: string;
  info?: InfoEntry[];
  /** set if the server cannot be queried */
  disabled?: boolean;
  error?: string;
}

/** a node of the output of "cluster nodes" */
export interface ClusterNode {
  id: string | undefined;
  node: string | undefined;
  hostname: string;
  aux: string;
  flags: string | undefined;
  primaryMaster: string | undefined;
  pingSent: string | undefined;
  pongReceived: string | undefined;
  configEpoch: string | undefined;
  linkState: string | undefined;
  slots: string;
}

/** "key:value" lines of "info" and "cluster info" */
function parseInfoLine(line: string): InfoEntry {
  const parts = line.trim().split(':');
  return {
    key: inflection.humanize(parts[0] ?? ''),
    value: parts.slice(1).join(':'),
  };
}

/** the output of "info" (and "cluster info" for clusters) of the connection, never throws: if the
 *  server cannot be queried the info is marked as disabled */
export async function getServerInfo(redisConnection: RedisConnection): Promise<ServerInfo> {
  const redisOpt = redisOptionsOf(redisConnection);
  const connectionInfo: ServerInfo = {
    label: redisConnection.label,
    host: redisOpt.host,
    port: redisOpt.port,
    db: redisConnection.options.db,
    connectionId: redisConnection.options.connectionId,
  };

  // info() function does not return as long this is in connecting state
  if (redisConnection.status !== 'ready') {
    return { ...connectionInfo, disabled: true, error: 'Status: ' + redisConnection.status };
  }

  try {
    let isCluster = false;
    const info = await redisConnection.info();
    const infoEntries = info.split('\n').map(function (line) {
      const parts = line.trim().split(':');
      if (parts[0] === 'cluster_enabled' && parts[1] === '1') isCluster = true;
      return parseInfoLine(line);
    });
    connectionInfo.info = infoEntries;

    if (isCluster) {
      try {
        const clusterInfo = await redisConnection.cluster('INFO');
        const infos = clusterInfo
          .split('\n')
          .filter((line) => line.trim())
          .map((line) => parseInfoLine(line));
        const clusterInfoIdx = infoEntries.findIndex((ci) => ci.key === 'Cluster enabled');
        infoEntries.splice(clusterInfoIdx + 1, 0, ...infos);
      } catch (errCI) {
        // catch this here to return normal "info" output at least
        console.warn(`Error calling "cluster info" on cluster connection ${connectionInfo.connectionId}`, errCI);
      }
    }
  } catch (errInfo) {
    console.error('getServerInfo', errInfo);
    console.error(
      'Error checking info for a connection: ' + connectionInfo.connectionId + ' - ' + JSON.stringify(errInfo),
    );
    connectionInfo.error = errorMessage(errInfo);
    // add if basic info is available, mark as unavailable
    connectionInfo.disabled = true;
  }
  return connectionInfo;
}

/** the nodes of the cluster ("cluster nodes") */
export async function getClusterNodes(redisConnection: RedisConnection): Promise<ClusterNode[]> {
  const cn = await logged('getClusterNodes', redisConnection.cluster('NODES'));
  return String(cn)
    .split('\n')
    .map((line): ClusterNode => {
      const fields = line.trim().split(' ');
      return {
        id: fields.shift(),
        node: fields.shift(),
        hostname: '',
        aux: '',
        flags: fields.shift(),
        primaryMaster: fields.shift(),
        pingSent: fields.shift(),
        pongReceived: fields.shift(),
        configEpoch: fields.shift(),
        linkState: fields.shift(),
        slots: fields.join(' '),
      };
    })
    .filter((n) => n.node !== undefined);
}
