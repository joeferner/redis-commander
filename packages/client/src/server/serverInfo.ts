import type { ServerInfo } from '../api/api.gen';
import { formatTtl } from '../values/format';

export type InfoSection = ServerInfo['sections'][number];

/** A field of "info" by section and key, undefined if missing */
export function infoField(info: ServerInfo, section: string, key: string): string | undefined {
  return info.sections
    .find((candidate) => candidate.name.toLowerCase() === section.toLowerCase())
    ?.fields.find((field) => field.key === key)?.value;
}

/** The numbers of a keyspace line ("keys=12,expires=1,avg_ttl=0") by name */
export function parseKeyspace(value: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const part of value.split(',')) {
    const [name, number] = part.split('=');
    if (name && number !== undefined && Number.isFinite(Number(number))) result[name] = Number(number);
  }
  return result;
}

/** The keys of all databases (section "Keyspace": db0, db1, …) */
export function totalKeys(info: ServerInfo): number | undefined {
  const keyspace = info.sections.find((section) => section.name.toLowerCase() === 'keyspace');
  if (!keyspace) return undefined;
  return keyspace.fields.reduce((sum, field) => sum + (parseKeyspace(field.value)['keys'] ?? 0), 0);
}

export interface Tile {
  label: string;
  value: string;
}

/** The figures shown at the top: what is missing (older Redis, other servers) is left out */
export function summary(info: ServerInfo): Tile[] {
  const field = (section: string, key: string) => infoField(info, section, key);
  const tiles: Tile[] = [];
  const add = (label: string, value: string | undefined) => {
    if (value !== undefined && value !== '') tiles.push({ label, value });
  };
  const version = field('Server', 'redis_version') ?? field('Server', 'valkey_version');
  add('Version', version);
  add('Mode', field('Server', 'redis_mode') ?? field('Server', 'server_mode'));
  const uptime = Number(field('Server', 'uptime_in_seconds'));
  add('Uptime', Number.isFinite(uptime) && uptime >= 0 ? formatTtl(uptime) : undefined);
  add('Clients', field('Clients', 'connected_clients'));
  const used = field('Memory', 'used_memory_human');
  const max = field('Memory', 'maxmemory_human');
  add('Memory', used && max && max !== '0B' ? `${used} of ${max}` : used);
  add('Ops/s', field('Stats', 'instantaneous_ops_per_sec'));
  const hits = Number(field('Stats', 'keyspace_hits'));
  const misses = Number(field('Stats', 'keyspace_misses'));
  if (Number.isFinite(hits) && Number.isFinite(misses) && hits + misses > 0) {
    add('Hit rate', `${((hits / (hits + misses)) * 100).toFixed(1)} %`);
  }
  const keys = totalKeys(info);
  add('Keys', keys?.toLocaleString());
  add('Role', field('Replication', 'role'));
  return tiles;
}

/** The sections with only the fields whose key or value contains the text (case ignored); empty ones left out */
export function filterSections(sections: InfoSection[], text: string): InfoSection[] {
  const needle = text.trim().toLowerCase();
  if (needle === '') return sections;
  return sections
    .map((section) => ({
      name: section.name,
      fields: section.fields.filter(
        (field) => field.key.toLowerCase().includes(needle) || field.value.toLowerCase().includes(needle),
      ),
    }))
    .filter((section) => section.fields.length > 0);
}
