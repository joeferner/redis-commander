import { describe, expect, it } from 'vitest';
import {
  initialConnectionValues,
  parseAddresses,
  toNewConnection,
  validateConnection,
  type ConnectionFormValues,
} from './connectionForm';

const values = (changes: Partial<ConnectionFormValues>): ConnectionFormValues => ({
  ...initialConnectionValues('mymaster'),
  ...changes,
});
const errorsOf = (changes: Partial<ConnectionFormValues>) =>
  Object.fromEntries(Object.entries(validateConnection(values(changes))).filter(([, error]) => error !== null));

describe('parseAddresses', () => {
  it('reads host:port lists separated by commas, spaces or new lines', () => {
    expect(parseAddresses('a:1, b\n[::1]:3  c.example:65535', 26379)).toEqual({
      addresses: [
        { host: 'a', port: 1 },
        { host: 'b', port: 26379 },
        { host: '::1', port: 3 },
        { host: 'c.example', port: 65535 },
      ],
      invalid: [],
    });
  });

  it('reports what is no address', () => {
    expect(parseAddresses('a:0 b:65536 c:x ::1 d:1', 6379).invalid).toEqual(['a:0', 'b:65536', 'c:x', '::1']);
  });
});

describe('validateConnection', () => {
  it('accepts the initial values', () => {
    expect(errorsOf({})).toEqual({});
  });

  it('checks the fields of the type', () => {
    expect(errorsOf({ host: ' ', port: 70000, db: -1 })).toEqual({
      host: 'Enter the host',
      port: 'A port from 1 to 65535',
      db: 'A database number from 0',
    });
    expect(errorsOf({ type: 'socket', host: '' })).toEqual({ path: 'Enter the path of the socket' });
    expect(errorsOf({ type: 'sentinel', sentinels: '', sentinelPasswordMode: 'own' })).toEqual({
      sentinels: 'Enter at least one sentinel',
      sentinelPassword: 'Enter the password',
    });
    expect(errorsOf({ type: 'cluster', nodes: 'x:y', db: '' })).toEqual({ nodes: 'Not a "host:port": x:y' });
  });
});

describe('toNewConnection', () => {
  it('builds a standalone connection without empty optional fields', () => {
    expect(toNewConnection(values({ host: ' redis ', port: '6380', db: '3' }))).toEqual({
      type: 'standalone',
      host: 'redis',
      port: 6380,
      db: 3,
      label: undefined,
      username: undefined,
      password: undefined,
      tls: false,
    });
  });

  it('builds custom TLS settings from the filled fields', () => {
    const tls = { mode: 'custom' as const, ca: ' CA ', cert: '', key: '', servername: 'redis.example' };
    expect(toNewConnection(values({ type: 'socket', path: '/run/redis.sock', tls }))).toMatchObject({
      type: 'socket',
      path: '/run/redis.sock',
      tls: { ca: 'CA', servername: 'redis.example' },
    });
  });

  it('builds a sentinel connection with the chosen sentinel password', () => {
    const sentinel = values({ type: 'sentinel', sentinels: 's1, s2:26380', password: 'redis-pw', label: 'prod' });
    expect(toNewConnection(sentinel)).toMatchObject({
      type: 'sentinel',
      label: 'prod',
      sentinels: [
        { host: 's1', port: 26379 },
        { host: 's2', port: 26380 },
      ],
      sentinelName: 'mymaster',
      sentinelPassword: undefined,
      sentinelTls: false,
      db: 0,
    });
    expect(toNewConnection({ ...sentinel, sentinelPasswordMode: 'redis' })).toMatchObject({
      sentinelPassword: 'redis-pw',
    });
    expect(
      toNewConnection({ ...sentinel, sentinelPasswordMode: 'own', sentinelPassword: 'sentinel-pw' }),
    ).toMatchObject({ sentinelPassword: 'sentinel-pw' });
  });

  it('builds a cluster connection; no certificate check only with TLS', () => {
    const cluster = values({ type: 'cluster', nodes: 'n1:7000 n2:7001', tlsNoValidation: true });
    expect(toNewConnection(cluster)).toEqual({
      type: 'cluster',
      nodes: [
        { host: 'n1', port: 7000 },
        { host: 'n2', port: 7001 },
      ],
      tlsNoValidation: false,
      label: undefined,
      username: undefined,
      password: undefined,
      tls: false,
    });
    expect(toNewConnection({ ...cluster, tls: { ...cluster.tls, mode: 'system' } })).toMatchObject({
      tls: true,
      tlsNoValidation: true,
    });
  });
});
