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
    // set in the callback below: `as boolean` keeps TypeScript from narrowing it to false
    let isCluster = false as boolean;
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

/** a section of "info": its name (e.g. "Server", "Keyspace") and its fields as Redis sends them */
export interface InfoSection {
  name: string;
  fields: { key: string; value: string }[];
}

/** parses the output of "info" or "cluster info": "# Section" lines start a section, "key:value" lines are its
 *  fields (the value may contain ":"); fields before the first section header go to a section named "" */
export function parseInfo(text: string): InfoSection[] {
  const sections: InfoSection[] = [];
  let current: InfoSection | undefined;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      current = { name: line.slice(1).trim(), fields: [] };
      sections.push(current);
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    if (!current) {
      current = { name: '', fields: [] };
      sections.push(current);
    }
    current.fields.push({ key: line.slice(0, colon), value: line.slice(colon + 1) });
  }
  return sections;
}

/** the raw info of a server: the sections of "info", and "cluster info" for clusters */
export interface RawServerInfo {
  sections: InfoSection[];
  /** fields of "cluster info", undefined if cluster mode is not enabled or it cannot be read */
  cluster?: InfoSection['fields'];
}

/** reads "info" (and "cluster info" if cluster mode is enabled); throws if the connection is not ready or Redis
 *  answers with an error */
export async function readServerInfo(redisConnection: RedisConnection): Promise<RawServerInfo> {
  // info() does not return as long as the connection is connecting
  if (redisConnection.status !== 'ready') {
    throw new Error(`Status: ${redisConnection.status}`);
  }
  const sections = parseInfo(await redisConnection.info());
  const result: RawServerInfo = { sections };
  const clusterEnabled = sections.some((s) => s.fields.some((f) => f.key === 'cluster_enabled' && f.value === '1'));
  if (clusterEnabled) {
    try {
      result.cluster = parseInfo(await redisConnection.cluster('INFO')).flatMap((s) => s.fields);
    } catch (err) {
      // the "info" output is returned at least
      console.warn(`Error calling "cluster info" on ${redisConnection.options.connectionId}`, err);
    }
  }
  return result;
}
