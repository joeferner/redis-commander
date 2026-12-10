import { describe, it, expect } from 'vitest';
// the build (npm test builds first), as the source contains TypeScript files
import { clusterAutoDetection } from '../build/lib/connections.js';
import { parseRedisHosts } from '../build/lib/util.js';

const clusterInfo = (enabled) => `# Cluster\r\ncluster_enabled:${enabled}\r\n`;

describe('connections: cluster auto-detection', () => {
  it('switches a connection to db 0 of a server with cluster mode to a cluster client', () => {
    expect(clusterAutoDetection(clusterInfo(1), 0)).toBe('switch');
  });

  it('keeps a connection to another db standalone, a cluster only has db 0 (#606, Dragonfly)', () => {
    expect(clusterAutoDetection(clusterInfo(1), 7)).toBe('keep-db');
  });

  it('does nothing without cluster mode', () => {
    expect(clusterAutoDetection(clusterInfo(0), 0)).toBe('none');
    expect(clusterAutoDetection(clusterInfo(0), 3)).toBe('none');
    expect(clusterAutoDetection('# Cluster\r\n', 0)).toBe('none');
  });
});

describe('connections: REDIS_HOSTS of the Docker image', () => {
  it('parses all forms of an entry, with defaults', () => {
    expect(parseRedisHosts('myhost,a:h1,b:h2:6380,c:h3:6381:3,d:h4:6382:4:se-cret')).toEqual([
      { label: 'default', host: 'myhost', port: 6379, password: '', dbIndex: 0 },
      { label: 'a', host: 'h1', port: 6379, password: '', dbIndex: 0 },
      { label: 'b', host: 'h2', port: 6380, password: '', dbIndex: 0 },
      { label: 'c', host: 'h3', port: 6381, password: '', dbIndex: 3 },
      { label: 'd', host: 'h4', port: 6382, password: 'se-cret', dbIndex: 4 },
    ]);
  });

  it('ignores spaces and empty entries', () => {
    expect(parseRedisHosts(' a:h1 , ,b:h2,')).toEqual([
      { label: 'a', host: 'h1', port: 6379, password: '', dbIndex: 0 },
      { label: 'b', host: 'h2', port: 6379, password: '', dbIndex: 0 },
    ]);
  });

  it('refuses a missing host, an invalid port or dbIndex', () => {
    expect(() => parseRedisHosts('a:')).toThrow('REDIS_HOSTS: no host in "a:"');
    expect(() => parseRedisHosts('a:h:0')).toThrow('REDIS_HOSTS: invalid port "0" for h');
    expect(() => parseRedisHosts('a:h:70000')).toThrow('REDIS_HOSTS: invalid port "70000" for h');
    expect(() => parseRedisHosts('a:h:6379:x')).toThrow('REDIS_HOSTS: invalid dbIndex "x" for h');
  });
});
