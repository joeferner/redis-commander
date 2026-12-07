import { describe, expect, it } from 'vitest';
import type { Connection } from '../api/api.gen';
import { connectionAddress, connectionName } from './connectionName';

const base: Connection = {
  id: 'c1',
  type: 'standalone',
  host: 'redis',
  port: 6379,
  db: 2,
  tls: false,
  foldingChar: ':',
};

describe('connectionName', () => {
  it('uses the label, else the address', () => {
    expect(connectionName({ ...base, label: 'cache' })).toBe('cache');
    expect(connectionName({ ...base, label: '' })).toBe('redis:6379 db 2');
  });

  it('describes the address of each connection type', () => {
    expect(connectionAddress({ ...base, type: 'socket', path: '/run/redis.sock' })).toBe('/run/redis.sock db 2');
    expect(connectionAddress({ ...base, type: 'sentinel', sentinelName: 'mymaster', port: 26379 })).toBe(
      'mymaster via redis:26379 db 2',
    );
    expect(connectionAddress({ ...base, type: 'cluster', db: 0 })).toBe('cluster redis:6379');
  });
});
