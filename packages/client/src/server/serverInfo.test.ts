import { describe, expect, it } from 'vitest';
import { fields, INFO } from './testInfo';
import { filterSections, infoField, parseKeyspace, summary, totalKeys } from './serverInfo';

describe('server info', () => {
  it('reads fields and the keyspace', () => {
    expect(infoField(INFO, 'server', 'redis_version')).toBe('7.2.4');
    expect(infoField(INFO, 'Server', 'nope')).toBeUndefined();
    expect(parseKeyspace('keys=10,expires=2,avg_ttl=0')).toEqual({ keys: 10, expires: 2, avg_ttl: 0 });
    expect(totalKeys(INFO)).toBe(1210);
    expect(totalKeys({ ...INFO, sections: [] })).toBeUndefined();
  });

  it('sums up the main figures, leaving out what is missing', () => {
    expect(summary(INFO)).toEqual([
      { label: 'Version', value: '7.2.4' },
      { label: 'Mode', value: 'standalone' },
      { label: 'Uptime', value: '1 d 2 h' },
      { label: 'Clients', value: '3' },
      { label: 'Memory', value: '1.05M' },
      { label: 'Ops/s', value: '12' },
      { label: 'Hit rate', value: '75.0 %' },
      { label: 'Keys', value: (1210).toLocaleString() },
      { label: 'Role', value: 'master' },
    ]);
    const limited = {
      ...INFO,
      sections: [{ name: 'Memory', fields: fields({ used_memory_human: '2M', maxmemory_human: '1G' }) }],
    };
    expect(summary(limited)).toEqual([{ label: 'Memory', value: '2M of 1G' }]);
  });

  it('filters the fields by key or value', () => {
    expect(filterSections(INFO.sections, ' MEMORY ').map((section) => section.name)).toEqual(['Memory']);
    expect(filterSections(INFO.sections, 'master')).toEqual([
      { name: 'Replication', fields: fields({ role: 'master' }) },
    ]);
    expect(filterSections(INFO.sections, '')).toBe(INFO.sections);
  });
});
