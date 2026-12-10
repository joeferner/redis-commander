import { describe, it, expect } from 'vitest';
// the build (npm test builds first), as the source contains TypeScript files
import { clusterAutoDetection } from '../build/lib/connections.js';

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
