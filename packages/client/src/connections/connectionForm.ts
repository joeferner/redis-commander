import type { ConnectionType, NewConnectionInput, ServerAddress, TlsSettings } from '../api/api.gen';

// The values of the add connection dialog and their conversion to a new connection of the API. Kept apart from the
// dialog so they can be tested without rendering it.

/** off: no TLS, system: TLS with the trusted CAs of the system, custom: own certificates and server name */
export type TlsMode = 'off' | 'system' | 'custom';

export interface TlsValues {
  mode: TlsMode;
  /** PEM */
  ca: string;
  /** PEM */
  cert: string;
  /** PEM */
  key: string;
  servername: string;
}

/** none: the sentinels need no password, redis: the password of the Redis server, own: a password of their own */
export type SentinelPasswordMode = 'none' | 'redis' | 'own';

export interface ConnectionFormValues {
  type: ConnectionType;
  label: string;
  /** standalone */
  host: string;
  port: number | string;
  /** socket */
  path: string;
  /** sentinel: "host:port" separated by commas, spaces or new lines */
  sentinels: string;
  sentinelName: string;
  sentinelPasswordMode: SentinelPasswordMode;
  sentinelPassword: string;
  sentinelTls: TlsValues;
  /** cluster: "host:port" separated by commas, spaces or new lines */
  nodes: string;
  tlsNoValidation: boolean;
  username: string;
  password: string;
  /** not for clusters (database 0 only) */
  db: number | string;
  tls: TlsValues;
}

export const DEFAULT_PORT = 6379;
export const DEFAULT_SENTINEL_PORT = 26379;

const noTls: TlsValues = { mode: 'off', ca: '', cert: '', key: '', servername: '' };

export function initialConnectionValues(defaultSentinelGroup: string): ConnectionFormValues {
  return {
    type: 'standalone',
    label: '',
    host: 'localhost',
    port: DEFAULT_PORT,
    path: '',
    sentinels: `localhost:${DEFAULT_SENTINEL_PORT}`,
    sentinelName: defaultSentinelGroup,
    sentinelPasswordMode: 'none',
    sentinelPassword: '',
    sentinelTls: noTls,
    nodes: `localhost:${DEFAULT_PORT}`,
    tlsNoValidation: false,
    username: '',
    password: '',
    db: 0,
    tls: noTls,
  };
}

export interface ParsedAddresses {
  addresses: ServerAddress[];
  /** the entries that are no "host", "host:port" or "[ipv6]:port" */
  invalid: string[];
}

/** Parses a list of "host:port" separated by commas, spaces or new lines; a missing port is the default port */
export function parseAddresses(text: string, defaultPort: number): ParsedAddresses {
  const result: ParsedAddresses = { addresses: [], invalid: [] };
  for (const entry of text.split(/[\s,]+/).filter((item) => item !== '')) {
    const match = /^(?:\[([^\]]+)\]|([^:[\]]+))(?::(\d+))?$/.exec(entry);
    const host = match?.[1] ?? match?.[2];
    const port = match?.[3] === undefined ? defaultPort : Number(match[3]);
    if (host && host.length <= 255 && isPort(port)) {
      result.addresses.push({ host, port });
    } else {
      result.invalid.push(entry);
    }
  }
  return result;
}

function isPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

function addressesError(text: string, defaultPort: number, what: string): string | null {
  const { addresses, invalid } = parseAddresses(text, defaultPort);
  if (invalid.length > 0) return `Not a "host:port": ${invalid.join(', ')}`;
  if (addresses.length === 0) return `Enter at least one ${what}`;
  if (addresses.length > 64) return `At most 64 ${what}s`;
  return null;
}

/** The errors of the form by field path, as @mantine/form expects them (null: valid) */
export function validateConnection(values: ConnectionFormValues): Record<string, string | null> {
  const errors: Record<string, string | null> = {};
  switch (values.type) {
    case 'standalone':
      errors['host'] = values.host.trim() === '' ? 'Enter the host' : null;
      errors['port'] = isPort(Number(values.port)) && values.port !== '' ? null : 'A port from 1 to 65535';
      break;
    case 'socket':
      errors['path'] = values.path.trim() === '' ? 'Enter the path of the socket' : null;
      break;
    case 'sentinel':
      errors['sentinels'] = addressesError(values.sentinels, DEFAULT_SENTINEL_PORT, 'sentinel');
      errors['sentinelPassword'] =
        values.sentinelPasswordMode === 'own' && values.sentinelPassword === '' ? 'Enter the password' : null;
      break;
    case 'cluster':
      errors['nodes'] = addressesError(values.nodes, DEFAULT_PORT, 'node');
      break;
  }
  if (values.type !== 'cluster') {
    const db = Number(values.db);
    errors['db'] = values.db !== '' && Number.isInteger(db) && db >= 0 ? null : 'A database number from 0';
  }
  return errors;
}

function tlsSettings(tls: TlsValues): boolean | TlsSettings {
  if (tls.mode !== 'custom') return tls.mode === 'system';
  const settings: TlsSettings = {};
  if (tls.ca.trim()) settings.ca = tls.ca.trim();
  if (tls.cert.trim()) settings.cert = tls.cert.trim();
  if (tls.key.trim()) settings.key = tls.key.trim();
  if (tls.servername.trim()) settings.servername = tls.servername.trim();
  return settings;
}

/** The new connection of the API for valid values (see validateConnection) */
export function toNewConnection(values: ConnectionFormValues): NewConnectionInput {
  const common = {
    label: values.label.trim() || undefined,
    username: values.username.trim() || undefined,
    password: values.password || undefined,
    tls: tlsSettings(values.tls),
  };
  const db = Number(values.db);
  switch (values.type) {
    case 'standalone':
      return { ...common, type: 'standalone', host: values.host.trim(), port: Number(values.port), db };
    case 'socket':
      return { ...common, type: 'socket', path: values.path.trim(), db };
    case 'sentinel': {
      const sentinelPassword = { none: undefined, redis: common.password, own: values.sentinelPassword || undefined };
      return {
        ...common,
        type: 'sentinel',
        sentinels: parseAddresses(values.sentinels, DEFAULT_SENTINEL_PORT).addresses,
        sentinelName: values.sentinelName.trim() || undefined,
        sentinelPassword: sentinelPassword[values.sentinelPasswordMode],
        sentinelTls: tlsSettings(values.sentinelTls),
        db,
      };
    }
    case 'cluster':
      return {
        ...common,
        type: 'cluster',
        nodes: parseAddresses(values.nodes, DEFAULT_PORT).addresses,
        tlsNoValidation: values.tls.mode !== 'off' && values.tlsNoValidation,
      };
  }
}
