import { z } from 'zod';
import { ConnectionId } from './connection.js';

/** a field of "info" or "cluster info" as Redis sends it */
const InfoField = z.object({ key: z.string(), value: z.string() });

/** the info of a Redis server */
export const ServerInfo = z
  .object({
    connectionId: ConnectionId,
    label: z.string().optional(),
    available: z.boolean().meta({ description: 'false if the server cannot be queried, see error' }),
    error: z.string().optional().meta({ description: 'Why the server cannot be queried' }),
    sections: z
      .array(z.object({ name: z.string(), fields: z.array(InfoField) }))
      .meta({ description: 'Sections of "info" (e.g. "Server", "Memory", "Keyspace"), empty if not available' }),
    cluster: z
      .array(InfoField)
      .optional()
      .meta({ description: 'Fields of "cluster info", set if cluster mode is enabled' }),
  })
  .meta({ id: 'ServerInfo', description: 'Info of a Redis server ("info", "cluster info")' });
export type ServerInfo = z.infer<typeof ServerInfo>;

/** a node of "cluster nodes" */
export const ClusterNode = z
  .object({
    id: z.string(),
    address: z.string().meta({ description: 'ip:port@cport[,hostname]' }),
    flags: z.array(z.string()).meta({ description: 'e.g. myself, master, slave, fail?, fail, handshake' }),
    master: z.string().optional().meta({ description: 'Id of the master of a replica' }),
    pingSent: z.number().int(),
    pongReceived: z.number().int(),
    configEpoch: z.number().int(),
    linkState: z.string().meta({ description: 'connected or disconnected' }),
    slots: z.array(z.string()).meta({ description: 'Slots or slot ranges served by a master, e.g. "0-5460"' }),
  })
  .meta({ id: 'ClusterNode', description: 'Node of a Redis cluster ("cluster nodes")' });
export type ClusterNode = z.infer<typeof ClusterNode>;
