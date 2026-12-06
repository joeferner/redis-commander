import { z } from 'zod';

/** id of a Redis connection of Redis Commander, as listed by the connections endpoint. Its format is not part of
 *  the API (today e.g. "R:host:port:db" or "S:sentinel:port:group:db").
 */
export const ConnectionId = z
  .string()
  .min(1)
  .max(1024)
  .meta({
    id: 'ConnectionId',
    description: 'Id of a Redis connection, as listed by the connections endpoint. Its format is not part of the API.',
    examples: ['R:localhost:6379:0'],
  });
export type ConnectionId = z.infer<typeof ConnectionId>;

/** host and port of a Redis server, sentinel or cluster node */
export const ServerAddress = z
  .object({
    host: z.string().min(1).max(255),
    port: z.number().int().min(1).max(65535),
  })
  .meta({ id: 'ServerAddress', description: 'Host and port of a Redis server, sentinel or cluster node' });
export type ServerAddress = z.infer<typeof ServerAddress>;

/** TLS settings of a connection, all optional: PEM texts of the certificates and the key, the expected server name */
export const TlsSettings = z
  .object({
    ca: z.string().max(65536).optional().meta({ description: 'CA certificate(s) to trust (PEM)' }),
    cert: z.string().max(65536).optional().meta({ description: 'Client certificate (PEM)' }),
    key: z.string().max(65536).optional().meta({ description: 'Private key of the client certificate (PEM)' }),
    servername: z.string().max(255).optional().meta({ description: 'Server name for SNI and the certificate check' }),
  })
  .meta({ id: 'TlsSettings', description: 'TLS settings, all optional' });
export type TlsSettings = z.infer<typeof TlsSettings>;

/** TLS of a connection: false (none), true (TLS with the system CAs) or custom settings */
const Tls = z
  .union([z.boolean(), TlsSettings])
  .default(false)
  .meta({ description: 'false: no TLS, true: TLS with the trusted CAs of the system, or custom TLS settings' });

const newConnectionFields = {
  label: z.string().max(256).optional().meta({ description: 'Name shown in the UI' }),
  username: z.string().max(256).optional().meta({ description: 'Redis ACL username' }),
  password: z.string().max(1024).optional().meta({ description: 'Redis password' }),
  tls: Tls,
};

/** a new connection to add, or to detect the databases of */
export const NewConnection = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('standalone'),
        host: z.string().min(1).max(255),
        port: z.number().int().min(1).max(65535).default(6379),
        db: z.number().int().min(0).default(0),
        ...newConnectionFields,
      })
      .meta({ id: 'NewStandaloneConnection', description: 'Redis server at a host and port' }),
    z
      .object({
        type: z.literal('socket'),
        path: z.string().startsWith('/').max(4096).meta({ description: 'Path of the unix socket' }),
        db: z.number().int().min(0).default(0),
        ...newConnectionFields,
      })
      .meta({ id: 'NewSocketConnection', description: 'Redis server at a unix socket' }),
    z
      .object({
        type: z.literal('sentinel'),
        sentinels: z.array(ServerAddress).min(1).max(64),
        sentinelName: z.string().max(256).optional().meta({
          description: 'Name of the group (master) at the sentinels, default from redis.defaultSentinelGroup',
        }),
        sentinelPassword: z.string().max(1024).optional().meta({ description: 'Password of the sentinels' }),
        sentinelTls: Tls,
        db: z.number().int().min(0).default(0),
        ...newConnectionFields,
      })
      .meta({ id: 'NewSentinelConnection', description: 'Redis server managed by sentinels' }),
    z
      .object({
        type: z.literal('cluster'),
        nodes: z.array(ServerAddress).min(1).max(64).meta({ description: 'Some nodes of the cluster' }),
        tlsNoValidation: z
          .boolean()
          .default(false)
          .meta({ description: 'Do not check the certificates of the nodes (custom TLS only, e.g. for AWS)' }),
        ...newConnectionFields,
      })
      .meta({ id: 'NewClusterConnection', description: 'Redis cluster, database 0 only' }),
  ])
  .meta({ id: 'NewConnection', description: 'Connection to add or to detect the databases of' });
export type NewConnection = z.infer<typeof NewConnection>;
export type NewConnectionInput = z.input<typeof NewConnection>;

/** type of a connection */
export const ConnectionType = z
  .enum(['standalone', 'socket', 'sentinel', 'cluster'])
  .meta({ id: 'ConnectionType', description: 'Type of a connection' });

/** a connection of Redis Commander */
export const Connection = z
  .object({
    id: ConnectionId,
    label: z.string().optional(),
    type: ConnectionType,
    host: z.string().optional().meta({ description: 'Host, first sentinel or first cluster node; unset for sockets' }),
    port: z.number().int().optional(),
    path: z.string().optional().meta({ description: 'Path of the unix socket' }),
    sentinelName: z.string().optional().meta({ description: 'Name of the group (master) at the sentinels' }),
    db: z.number().int().min(0),
    tls: z.boolean().meta({ description: 'true if the connection to Redis uses TLS' }),
    foldingChar: z.string().meta({ description: 'Separator of the key names for the key tree' }),
  })
  .meta({ id: 'Connection', description: 'Connection to a Redis server' });
export type Connection = z.infer<typeof Connection>;

/** the databases of a server, from "info keyspace" and "config get databases" */
export const DatabaseInfo = z
  .object({
    server: z.string().meta({ description: 'Type of the connection and host' }),
    databases: z
      .array(z.object({ db: z.number().int().min(0), keys: z.number().int().min(0) }))
      .meta({ description: 'The databases holding keys and their number of keys' }),
    max: z.number().int().min(1).meta({ description: 'Number of databases of the server, 16 if it cannot be read' }),
  })
  .meta({ id: 'DatabaseInfo', description: 'Databases of a Redis server' });
export type DatabaseInfo = z.infer<typeof DatabaseInfo>;
