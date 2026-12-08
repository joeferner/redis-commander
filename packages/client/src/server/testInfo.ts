import type { ServerInfo } from '../api/api.gen';

/** Test data: the info of a standalone server */
export const fields = (entries: Record<string, string>) =>
  Object.entries(entries).map(([key, value]) => ({ key, value }));

export const INFO: ServerInfo = {
  connectionId: 'c1',
  available: true,
  sections: [
    {
      name: 'Server',
      fields: fields({ redis_version: '7.2.4', redis_mode: 'standalone', uptime_in_seconds: '93784' }),
    },
    { name: 'Clients', fields: fields({ connected_clients: '3' }) },
    { name: 'Memory', fields: fields({ used_memory_human: '1.05M', maxmemory_human: '0B' }) },
    {
      name: 'Stats',
      fields: fields({ instantaneous_ops_per_sec: '12', keyspace_hits: '75', keyspace_misses: '25' }),
    },
    { name: 'Replication', fields: fields({ role: 'master' }) },
    { name: 'Keyspace', fields: fields({ db0: 'keys=10,expires=2,avg_ttl=0', db3: 'keys=1200,expires=0,avg_ttl=0' }) },
  ],
};
