// Types shared by the server modules: connection settings and the ioredis clients created from them.

import type { Cluster, Redis } from 'ioredis';
import type { ConnectionOptions } from 'tls';

/** host and port of a Redis server, sentinel or cluster node */
export interface ServerAddress {
  host: string;
  port: number;
}

/** kind of a connection, part of its id (R:, U:, S:, C:) */
export type ConnectionType = 'standalone' | 'socket' | 'sentinel' | 'cluster';

/**
 * Settings of one Redis connection: an entry of the config key "connections", the command line
 * parameters or a connection added in the web UI.
 */
export interface ConnectionConfig {
  label?: string;
  host?: string;
  port?: number;
  /** unix socket */
  path?: string;
  dbIndex?: number;
  username?: string;
  password?: string;
  connectionName?: string;
  /** do not reconnect after the connection is lost */
  optional?: boolean;
  /** true for TLS without further options, or the options of tls.connect() */
  tls?: boolean | ConnectionOptions;
  sentinels?: ServerAddress[];
  sentinelName?: string;
  sentinelUsername?: string;
  sentinelPassword?: string;
  sentinelTLS?: boolean | ConnectionOptions;
  clusters?: ServerAddress[];
  isCluster?: boolean;
  clusterScaleReads?: 'master' | 'slave' | 'all';
  clusterNoTlsValidation?: boolean;
  foldingChar?: string;
  /** set by createRedisClient() */
  connectionId?: string;
}

/** properties redis-commander adds to the options of an ioredis client (lib/util.ts createRedisClient()) */
export interface RedisCommanderOptions {
  connectionId: string;
  type: ConnectionType;
  foldingChar: string;
  clusterNoTlsValidation?: boolean;
  isOptional?: boolean;
  /** cluster clients: the cluster nodes and the database (always 0) */
  clusters?: ServerAddress[];
  db?: number;
  tls?: ConnectionOptions;
  /** names of all commands and of the read-only commands the server knows (lib/connections.ts) */
  commandList?: { all: string[]; ro: string[] };
  /** modules installed on the server, from "module list": { name: ..., ver: ... } */
  moduleList?: Record<string, unknown>[];
}

/** an ioredis client of a connection, with the label of the connection */
export type RedisConnection = (Redis | Cluster) & { label?: string; options: RedisCommanderOptions };
