import fs from 'fs';
import type { ConnectionOptions } from 'tls';
import path from 'path';
import crypto from 'crypto';
import net from 'net';
import config from 'config';
// extendDeep() and setPath() are no longer part of config.util since node-config 4.2
import { Util as configUtil } from 'config/lib/util.js';
import { Cluster, Redis, type ClusterOptions, type RedisOptions } from 'ioredis';
import * as ssoKeys from './ssoKeys.js';
import type {
  ConfigWithConnections,
  ConnectionConfig,
  ConnectionType,
  RedisConnection,
  ServerAddress,
} from './types.js';

// NOTE: this a patch until official support is out
import prepareIoredis from './ioredis-stream.js';
import { hostnameOf } from './express/security.js';
prepareIoredis();

/** content of the config file of versions before 0.5 in the home directory, converted to the current format */
interface DeprecatedConfig {
  ui?: { sidebarWidth: unknown; cliHeight: unknown; cliOpen: unknown; locked: unknown };
  connections?: unknown;
}

/** text of an error for log messages: its message, or the error as JSON if it has none */
function errorText(err: unknown): string {
  const message = (err as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message ? message : JSON.stringify(err);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function distinct(items: string[]): string[] {
  // object keys: same order as before the conversion to TypeScript (integer-like keys first)
  const hash: Record<string, true> = {};
  items.forEach(function (item) {
    hash[item] = true;
  });
  return Object.keys(hash);
}

const htmlEntities: Record<string, number> = {
  quot: 34,
  amp: 38,
  apos: 39,
  lt: 60,
  gt: 62,
};

function decodeHTMLEntities(string: string): string {
  return string.replace(/&(\w)*;/g, function (c) {
    // unknown entities become "\0", as before the conversion to TypeScript
    return String.fromCharCode(htmlEntities[c.substring(1, c.indexOf(';'))] ?? 0);
  });
}

/** unlinks the file, does nothing if it does not exist */
async function unlinkIfExists(file: string): Promise<void> {
  if (fs.existsSync(file)) {
    await fs.promises.unlink(file);
  }
}

// Config Util functions - used for old config file inside home dir
// ==========
function hasDeprecatedConfig(): boolean {
  return fs.existsSync(getDeprecatedConfigPath());
}

/** reads the config file of versions before 0.5, throws an error if it cannot be read or parsed */
async function getDeprecatedConfig(): Promise<DeprecatedConfig> {
  const configPath = getDeprecatedConfigPath();
  const data = await fs.promises.readFile(configPath, 'utf8');
  const newConfig: DeprecatedConfig = {};
  let oldConfig: Record<string, unknown>;
  try {
    oldConfig = JSON.parse(data) as Record<string, unknown>;
  } catch (e) {
    throw new Error('Failed to unserialize old configuration at ' + configPath + ': ' + errorMessage(e), { cause: e });
  }
  // fallback for old config format - rewrite to new one
  if (oldConfig['sidebarWidth']) {
    newConfig.ui = {
      sidebarWidth: oldConfig['sidebarWidth'],
      cliHeight: oldConfig['CLIHeight'],
      cliOpen: oldConfig['CLIOpen'],
      locked: oldConfig['locked'],
    };
  }
  if (oldConfig['default_connections']) {
    newConfig.connections = oldConfig['default_connections'];
  }
  return newConfig;
}

async function deleteDeprecatedConfig(): Promise<void> {
  await unlinkIfExists(getDeprecatedConfigPath());
}

/** the local config file of node-config, an empty object if it does not exist */
async function readNewLocalConfig(newConfigFile: string): Promise<Record<string, unknown>> {
  if (!fs.existsSync(newConfigFile)) return {};
  let data;
  try {
    data = await fs.promises.readFile(newConfigFile, 'utf8');
  } catch (e) {
    // error handling probably not needed as node-config module already tries to read this file and
    // exits with error on failure...
    throw new Error('ERROR reading configuration file at ' + newConfigFile + ': ' + errorMessage(e), { cause: e });
  }
  try {
    return JSON.parse(data) as Record<string, unknown>;
  } catch (e) {
    throw new Error('ERROR unserialize configuration file at ' + newConfigFile + ': ' + errorMessage(e), { cause: e });
  }
}

/** merges the config file of versions before 0.5 into the local config file and deletes it.
 *  Errors are logged, never thrown. */
async function migrateDeprecatedConfig(): Promise<void> {
  const oldConfigFile = getDeprecatedConfigPath();
  const newConfigFile = getConfigPath('local');

  if (!hasDeprecatedConfig()) {
    console.log('SUCCESS: No old configuration exists at ' + oldConfigFile + '. Migration ended.');
    return;
  }

  let oldConfig;
  try {
    oldConfig = await getDeprecatedConfig();
  } catch (err) {
    console.log('ERROR reading old config file at ' + oldConfigFile + '. Migration aborted.');
    console.log('ERROR: ' + errorText(err));
    return;
  }

  // now read new config file if exists and merge booth before writing back
  let newConfig;
  try {
    newConfig = await readNewLocalConfig(newConfigFile);
  } catch (errNew) {
    console.log('ERROR reading existing new config file at ' + newConfigFile + '. ');
    console.log('  Please check file and fix syntax and/or delete it. Migration aborted.');
    console.log('ERROR: ' + errorText(errNew));
    return;
  }

  // extendDeep replaces array - need to merge "connections" before manually
  if (Array.isArray(newConfig['connections']) && Array.isArray(oldConfig.connections)) {
    const oldConnections: unknown[] = oldConfig.connections;
    (newConfig['connections'] as unknown[]).forEach(function (con) {
      oldConnections.push(con);
    });
  }
  const merged = configUtil.extendDeep(newConfig, oldConfig) as Record<string, unknown>;
  try {
    await saveLocalConfig(merged);
  } catch (errSave) {
    console.log('ERROR saving new config file to ' + newConfigFile + '. Migration aborted.');
    console.log('ERROR: ' + errorText(errSave));
    return;
  }
  console.log(
    'SUCCESS: Old configuration from ' + oldConfigFile + ' migrated to new config file ' + newConfigFile + '.',
  );

  try {
    await deleteDeprecatedConfig();
    console.log('SUCCESS: Old config file ' + oldConfigFile + ' deleted.');
  } catch (errDel) {
    console.log('ERROR deleting old config file at ' + oldConfigFile + '. Please delete manually.');
    console.log('ERROR: ' + errorText(errDel));
  }
}

/** Function to create a new redis client object by given parameter
 *  This one is used by creating clients at startup from command line, config file
 *  or new connections added via UI during runtime.
 *  The redis client created can be either a normal redis client or a sentinel client, base on
 *  configuration given.
 *
 *  @param clientConfig - configuration to create client from, its connectionId is set
 */
function createRedisClient(clientConfig: ConnectionConfig): RedisConnection {
  let clusterOpts: ClusterOptions | null = null;
  let conId: string;
  let conType: ConnectionType;

  const redisOpts: RedisOptions = {
    //showFriendlyErrorStack: true,
    db: clientConfig.dbIndex,
    username: clientConfig.username ?? undefined,
    password: clientConfig.password,
    connectionName: clientConfig.connectionName || config.get<string>('redis.connectionName'),
    // resolve host names to IPv4 or IPv6 addresses (ioredis default is IPv4 only), applies to
    // sentinels and cluster nodes too
    family: 0,
    // RESP2 as with ioredis 5 (ioredis 6 uses RESP3 by default): servers before Redis 6 and some proxies
    // do not support RESP3, and the web CLI and the import/export expect the reply shapes of RESP2
    protocol: 2,
    retryStrategy: function (times) {
      return times > 10 ? 3000 : 1000;
    },
  };

  if (clientConfig.optional) {
    // ioredis reconnects only if retryStrategy returns a number
    redisOpts.retryStrategy = () => null;
  }

  // add tls support (simple and complex)
  // 1) boolean flag - simple tls without cert validation and similiar
  // 2) object - all params allowed for tls socket possible (see https://nodejs.org/api/tls.html#tls_tls_createsecurecontext_options)
  let tls: ConnectionOptions | undefined;
  if (typeof clientConfig.tls === 'boolean' && clientConfig.tls) {
    tls = {};
  } else if (typeof clientConfig.tls === 'object') {
    tls = clientConfig.tls;
  }
  if (tls) redisOpts.tls = tls;

  if (clientConfig.sentinels) {
    Object.assign(redisOpts, {
      sentinels: clientConfig.sentinels,
      name: getRedisSentinelGroupName(clientConfig.sentinelName),
      sentinelUsername: clientConfig.sentinelUsername || null,
      sentinelPassword: clientConfig.sentinelPassword || null,
    });
    // add sentinel tls support (simple and complex)
    // 1) boolean flag - simple tls without cert validation and similiar
    // 2) object - all params allowed for tls socket possible (see https://nodejs.org/api/tls.html#tls_tls_createsecurecontext_options)
    if (typeof clientConfig.sentinelTLS === 'boolean' && clientConfig.sentinelTLS) {
      redisOpts.enableTLSForSentinelMode = true;
      redisOpts.sentinelTLS = tls || {};
    } else if (typeof clientConfig.sentinelTLS === 'object') {
      redisOpts.enableTLSForSentinelMode = true;
      redisOpts.sentinelTLS = clientConfig.sentinelTLS;
    } else {
      redisOpts.enableTLSForSentinelMode = false;
    }
    const firstSentinel = clientConfig.sentinels[0];
    conId = `S:${firstSentinel?.host}:${firstSentinel?.port}:${redisOpts.name}-${redisOpts.db}`;
    conType = 'sentinel';
  } else if (clientConfig.clusters || clientConfig.isCluster) {
    clusterOpts = {
      scaleReads: clientConfig.clusterScaleReads || 'master',
      redisOptions: redisOpts,
    };
    // clusters might not be set but isCluster only -> one server and port defined in normal redis parameter,
    // no full ist of clusters available. This might be triggered if connection to redis server is established
    // and active cluster config found
    // no create valid clusters list
    if (clientConfig.isCluster && !clientConfig.clusters) {
      clientConfig.clusters = [{ host: clientConfig.host ?? '', port: clientConfig.port ?? 0 }];
    }
    // special setup needed for AWS (and other?) where trying to connect to all nodes
    // a certificate error is thrown about certificate not holding IP addresses of nodes
    if (clientConfig.clusterNoTlsValidation && typeof clientConfig.tls === 'object') {
      clientConfig.tls.rejectUnauthorized = false;
    }

    // cluster does not support SELECT command and different DBs, forced set to 0
    redisOpts.db = 0;

    const firstNode = clientConfig.clusters?.[0];
    conId = `C:${firstNode?.host}:${firstNode?.port}:${redisOpts.db}`;
    conType = 'cluster';
  } else {
    Object.assign(redisOpts, {
      port: clientConfig.port,
      host: clientConfig.host,
      path: clientConfig.path,
    });
    if (clientConfig.path) {
      // unix-socket:
      // no need for strong crypto here, just short string hopefully unique between different socket paths
      // only needed if someone uses this app with multiple different local redis sockets...
      // ATTN: use no hardcoded algorithm as some systems may not support it. just search for a sha-something
      const hashAlg = crypto.getHashes().find((h) => h.startsWith('sha')) ?? 'sha256';
      const cid = crypto.createHash(hashAlg).update(clientConfig.path).digest('hex').substring(24);
      conId = `U:${cid}:${redisOpts.db}`;
      conType = 'socket';
    } else {
      conId = `R:${redisOpts.host}:${redisOpts.port}:${redisOpts.db}`;
      conType = 'standalone';
    }
  }

  const client = (
    clusterOpts ? new Cluster(clientConfig.clusters ?? [], clusterOpts) : new Redis(redisOpts)
  ) as RedisConnection;
  if (clusterOpts) {
    client.options.clusters = clientConfig.clusters;
    client.options.db = redisOpts.db;
    if (redisOpts.tls) client.options.tls = redisOpts.tls;
  }

  client.label = clientConfig.label;
  Object.assign(client.options, {
    connectionId: (clientConfig.connectionId = conId),
    type: conType,
    foldingChar: clientConfig.foldingChar || config.get<string>('ui.foldingChar'),
    clusterNoTlsValidation: clientConfig.clusterNoTlsValidation,
  });
  if (clientConfig.optional) client.options.isOptional = true;
  return client;
}

// functions related to new config files from node-config
// ==========

/**
 * Connections given by the env var REDIS_HOSTS or the command line (e.g. --redis-host, --redis-password): kept in
 * memory only, saveConnections() leaves them out, so their passwords are not written to disk (#602). They are created
 * again from the env vars and parameters on every start.
 */
const inMemoryConnections = new WeakSet<ConnectionConfig>();

/** marks a connection of config.connections as kept in memory only, saveConnections() leaves it out */
function keepInMemoryOnly(connection: ConnectionConfig): void {
  inMemoryConnections.add(connection);
}

/** true if the connection is kept in memory only (keepInMemoryOnly()) */
function isInMemoryOnly(connection: ConnectionConfig): boolean {
  return inMemoryConnections.has(connection);
}

/**
 * Parses the env var REDIS_HOSTS of the Docker image: comma separated connections of the form
 * `host`, `label:host`, `label:host:port`, `label:host:port:dbIndex` or `label:host:port:dbIndex:password`
 * (defaults: label "default", port 6379, dbIndex 0, no password). Throws for an invalid port or dbIndex.
 */
function parseRedisHosts(redisHosts: string): ConnectionConfig[] {
  return redisHosts
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const parts = entry.split(':');
      const [label, host, port = '6379', dbIndex = '0', password = ''] =
        parts.length === 1 ? ['default', parts[0]] : parts;
      if (!host) throw new Error(`REDIS_HOSTS: no host in "${entry}"`);
      if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
        throw new Error(`REDIS_HOSTS: invalid port "${port}" for ${host}`);
      }
      if (!/^\d+$/.test(dbIndex)) throw new Error(`REDIS_HOSTS: invalid dbIndex "${dbIndex}" for ${host}`);
      return { label: label || 'default', host, port: Number(port), password, dbIndex: Number(dbIndex) };
    });
}

/** Helper to save all current connections defined inside config object into
 *  configuration file for connections, except the ones kept in memory only (keepInMemoryOnly())
 *
 *  @see getConfigPath
 *  @param configObject - config object to save configurations from
 */
async function saveConnections(configObject: ConfigWithConnections): Promise<void> {
  // only save "connections" part, nothing else from config object
  const keep = configObject.connections.map((c) => !inMemoryConnections.has(c));
  const connections = configObject.util.toObject(configObject.connections) as ConnectionConfig[];
  const saveCfg = {
    connections: connections
      .filter((_c, idx) => keep[idx])
      .map(function (c) {
        delete c.connectionId;
        return c;
      }),
  };
  await fs.promises.writeFile(getConfigPath('connections'), JSON.stringify(saveCfg, null, 2));
}

async function saveLocalConfig(configObject: Record<string, unknown>): Promise<void> {
  await fs.promises.writeFile(getConfigPath('local'), JSON.stringify(configObject, null, 2));
}

async function deleteConfig(configFile: 'local' | 'connections'): Promise<void> {
  await unlinkIfExists(getConfigPath(configFile));
}

function getDeprecatedConfigPath(): string {
  let homePath = process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'];
  if (typeof homePath === 'undefined') {
    console.log('Home directory not found for configuration file. Using current directory as fallback.');
    homePath = '.';
  }
  return path.join(homePath, '.redis-commander');
}

/** file of the local config (config key "local") or of the saved connections ("connections") */
function getConfigPath(configFile: 'local' | 'connections'): string {
  // getEnv() is undefined without the env var NODE_CONFIG_DIR, node-config reads ./config then
  const configPath =
    (config.util.getEnv('NODE_CONFIG_DIR') as string | undefined) ?? path.join(process.cwd(), 'config');
  if (configFile === 'local') {
    return path.join(configPath, 'local.json');
  } else {
    // connections
    return path.join(configPath, 'local-' + config.util.getEnv('NODE_ENV') + '.json');
  }
}

function validateConfig(): void {
  const c = config;
  let errCount = 0;

  const hasError = function (msg: string): void {
    errCount++;
    console.error(msg);
  };

  const convertBoolean = function (key: string, ignoreError?: boolean): void {
    if (c.has(key)) {
      const value = c.get<unknown>(key);
      switch (typeof value) {
        case 'boolean':
          return;

        case 'number':
          if (value === 0) configUtil.setPath(c, key.split('.'), false);
          else if (value === 1) configUtil.setPath(c, key.split('.'), true);
          else if (ignoreError !== true) hasError(`Config key "${key}" has invalid value. Value must be boolean!`);
          break;

        case 'string':
          switch (value.toLowerCase()) {
            case 'true':
            case 'yes':
            case 'on':
            case '1':
              configUtil.setPath(c, key.split('.'), true);
              break;
            case 'false':
            case 'no':
            case 'off':
            case '0':
              configUtil.setPath(c, key.split('.'), false);
              break;
            default:
              if (ignoreError !== true) hasError(`Config key "${key}" has invalid value. Value must be boolean!`);
          }
          break;

        default:
          if (ignoreError !== true) hasError(`Config key "${key}" has invalid value. Value must be boolean!`);
      }
    }
  };

  const convertNumbers = function (key: string): void {
    if (c.has(key)) {
      const value = c.get<unknown>(key);
      switch (typeof value) {
        case 'number':
          return;
        case 'string':
          if (isNaN(Number(value))) {
            hasError(`Config key "${key}" has invalid value (current: ${value}). Value must be a number!`);
            return;
          }

          configUtil.setPath(c, key.split('.'), Number(value));
          break;
        default: {
          hasError(`Config key "${key}" has invalid value (current: ${String(value)}). Value must be a number!`);
          return;
        }
      }
    }
  };

  const validateNumbers = function (key: string, isInteger: boolean, minValue: number, maxValue: number): void {
    if (c.has(key)) {
      const value = c.get<number>(key);
      if (isInteger && !Number.isInteger(value)) {
        hasError(`Config key "${key}" value (current: ${value}) must be an integer number!`);
        return;
      }

      if (value < minValue || value > maxValue)
        hasError(`Config key "${key}" value (current: ${value}) must be in range ${minValue} - ${maxValue}!`);
    }
  };

  const validateFoldingChar = function (key: string): void {
    if (c.has(key)) {
      switch (c.get<unknown>(key)) {
        case '&':
        case '?':
        case '*': {
          hasError(`Characters &, ? and * are not allowed for config key ${key}`);
          return;
        }
      }
    }
  };

  // hard-coded list of all boolean config values so far...
  // try to convert if string or similar to "real" boolean.
  // is a string if set via env var, boolean for json config file
  [
    'noSave',
    'noLogData',
    'ui.locked',
    'ui.cliOpen',
    'ui.binaryAsHex',
    'redis.flushOnImport',
    'redis.readOnly',
    'redis.useScan',
    'sso.enabled',
    'sso.jwksAllowInsecureHttp',
  ].forEach((key) => convertBoolean(key));

  // following config key MAY be a boolean or a real string, throw no error if not a boolean but do convert 0/1/true/..
  convertBoolean('server.trustProxy', true);

  // convert numbers and check if within valid range (e.g. ports)
  ['ui.sidebarWidth', 'ui.cliHeight', 'redis.scanCount', 'server.port', 'ui.maxHashFieldSize'].forEach(convertNumbers);

  validateNumbers('ui.sidebarWidth', true, 1, Number.MAX_VALUE);
  validateNumbers('ui.cliHeight', true, 1, Number.MAX_VALUE);
  validateNumbers('ui.maxHashFieldSize', true, 0, Number.MAX_VALUE);
  validateNumbers('redis.scanCount', true, 0, Number.MAX_VALUE);
  validateNumbers('server.port', true, 1, 65535);

  validateFoldingChar('ui.foldingChar');

  // validation of numbers at connections specific settings
  for (let index = 0; index < c.get<unknown[]>('connections').length; ++index) {
    convertBoolean('connections.' + index + '.isCluster');
    convertBoolean('connections.' + index + '.clusterNoTlsValidation');
    convertNumbers('connections.' + index + '.dbIndex');
    validateNumbers('connections.' + index + '.dbIndex', true, 0, Number.MAX_VALUE); // we do not know real server config, allow max...
    // check if optional foldingChar does not contain forbidden char
    validateFoldingChar('connections.' + index + '.foldingChar');

    // check - port needs to be defined for "normal" redis, ignored for sentinel and cluster
    const sentinelsKey = 'connections.' + index + '.sentinels';
    const clustersKey = 'connections.' + index + '.clusters';
    if (c.has(sentinelsKey) && c.get<unknown>(sentinelsKey)) {
      try {
        configUtil.setPath(
          c,
          sentinelsKey.split('.'),
          parseRedisServerList(sentinelsKey, c.get<unknown>(sentinelsKey)),
        );
      } catch (e) {
        hasError(errorMessage(e));
      }
      const groupName = 'connections.' + index + '.sentinelName';
      if (!c.has(groupName)) configUtil.setPath(c, groupName.split('.'), c.get<string>('redis.defaultSentinelGroup'));
    } else if (c.has(clustersKey) && c.get<unknown>(clustersKey)) {
      try {
        configUtil.setPath(c, clustersKey.split('.'), parseRedisServerList(clustersKey, c.get<unknown>(clustersKey)));
      } catch (e) {
        hasError(errorMessage(e));
      }
    } else {
      convertNumbers('connections.' + index + '.port');
      validateNumbers('connections.' + index + '.port', true, 1, 65535);
    }

    // special case tls, can either be a boolean or object or stringified JSON
    const tlsKey = 'connections.' + index + '.tls';
    if (c.has(tlsKey)) {
      const tlsProp = c.get<unknown>(tlsKey);
      switch (typeof tlsProp) {
        case 'boolean':
          break;
        case 'object':
          break;
        case 'number':
          convertBoolean(tlsKey);
          break;
        case 'string':
          if (tlsProp.startsWith('{')) {
            try {
              configUtil.setPath(c, tlsKey.split('.'), JSON.parse(tlsProp));
            } catch {
              hasError(
                `Invalid type for key ${tlsKey}: must be either boolean or object with tls socket params or json parsable string`,
              );
            }
          } else convertBoolean(tlsKey);
          break;
        default:
          hasError(`Invalid type for key ${tlsKey}: must be either boolean or object with tls socket params`);
      }
    }
  }

  // check url prefix - must start with / and must not end with it (just remove it than for easier cases)
  let urlPrefix = c.get<string>('server.urlPrefix');
  if (urlPrefix === '/' || urlPrefix === '//') {
    configUtil.setPath(c, ['server', 'urlPrefix'], '');
    urlPrefix = '';
  }
  if (urlPrefix && !urlPrefix.startsWith('/')) {
    hasError(`Config key "server.urlPrefix" value must start with leading "/" (current: "${urlPrefix}")`);
  } else if (urlPrefix.length > 1 && urlPrefix.endsWith('/')) {
    if (urlPrefix.endsWith('//'))
      hasError(`Config key "server.urlPrefix" value must not end with "/" (current: "${urlPrefix}")`);
    else configUtil.setPath(c, ['server', 'urlPrefix'], urlPrefix.slice(0, -1));
  }

  // check url signin path - must not be empty and not start with slash
  const signinPath = c.get<string>('server.signinPath');
  if (signinPath === '' || signinPath.startsWith('/')) {
    hasError(
      `Config key "server.signinPath" value must not be empty and not start with leading "/" (current: "${signinPath}")`,
    );
  }

  // frame-ancestors of the Content-Security-Policy: CSP sources separated by spaces, e.g. "'self' https://example.com"
  const frameAncestors = c.get<unknown>('server.frameAncestors');
  if (typeof frameAncestors !== 'string' || !frameAncestors.trim() || /[;,\r\n]/.test(frameAncestors)) {
    hasError(
      `Config key "server.frameAncestors" must be a list of sources separated by spaces, e.g. "'self'" or "'none'" (current: ${JSON.stringify(frameAncestors)})`,
    );
  }

  // allowed host names (DNS rebinding protection): a list, or a comma separated string (environment variable)
  const allowedHostsValue = c.get<unknown>('server.allowedHosts');
  let allowedHostsList: string[] = [];
  if (Array.isArray(allowedHostsValue) && allowedHostsValue.every((h) => typeof h === 'string')) {
    allowedHostsList = allowedHostsValue;
  } else if (typeof allowedHostsValue === 'string') {
    allowedHostsList = allowedHostsValue.split(',');
  } else if (allowedHostsValue !== undefined && allowedHostsValue !== null) {
    hasError(
      `Config key "server.allowedHosts" must be a list of host names (current: ${JSON.stringify(allowedHostsValue)})`,
    );
  }
  const allowedHosts: string[] = [];
  for (const entry of allowedHostsList.map((h) => h.trim()).filter((h) => h)) {
    const domain = entry.startsWith('.');
    const name = domain ? entry.slice(1) : entry;
    // the host name only: no scheme, port or path (IP addresses and localhost are always allowed)
    const hostname = net.isIP(name) ? name : name.includes(':') ? undefined : hostnameOf(name);
    if (!hostname) {
      hasError(
        `Config key "server.allowedHosts" must be a list of host names without scheme and port, ".example.com" for a domain and its subdomains (invalid: ${JSON.stringify(entry)})`,
      );
    } else {
      allowedHosts.push(domain ? `.${hostname}` : hostname);
    }
  }
  configUtil.setPath(c, ['server', 'allowedHosts'], allowedHosts);

  // check optional list of jwt singing algorithms used for sso from external app - must be a list (or empty string for all)
  // a comma separated string is allowed too to be able to set more than one algorithm via environment variable
  if (!Array.isArray(c.get<unknown>('sso.jwtAlgorithms'))) {
    const algorithms = String(c.get<unknown>('sso.jwtAlgorithms'))
      .split(',')
      .map((alg) => alg.trim())
      .filter((alg) => alg);
    if (algorithms.length === 0 || algorithms.some((alg) => alg.toLowerCase() === 'none')) {
      console.warn('Attention - insecure "none" algorithm allowed to check external SSO JWT token');
    }
    configUtil.setPath(c, ['sso', 'jwtAlgorithms'], algorithms.length ? algorithms : '');
  }

  // check keys used to validate the signature of external SSO JWT tokens
  if (c.get<boolean>('sso.enabled')) {
    convertNumbers('sso.jwksCacheMaxAge');
    validateNumbers('sso.jwksCacheMaxAge', true, 0, Number.MAX_VALUE);

    const keySources = ['sso.jwtSharedSecret', 'sso.jwtPublicKey', 'sso.jwksUri'].filter(
      (key) => !!c.get<unknown>(key),
    );
    if (keySources.length === 0) {
      hasError(
        'SSO login is enabled but no key to validate the JWT signature configured. Set one of the config keys "sso.jwtSharedSecret", "sso.jwtPublicKey" or "sso.jwksUri"',
      );
    } else if (keySources.length > 1) {
      hasError(
        `Only one key to validate SSO JWT signatures allowed but more than one configured: ${keySources.join(', ')}`,
      );
    } else if (keySources[0] !== 'sso.jwtSharedSecret') {
      // public keys must never be accepted for HMAC signatures - everybody knowing the public key
      // (it is public...) could use it as shared secret to sign tokens on his own
      const configuredAlgorithms = c.get<unknown>('sso.jwtAlgorithms');
      const algorithms: unknown[] = Array.isArray(configuredAlgorithms) ? configuredAlgorithms : [];
      const hmacAlgorithms = algorithms.filter((alg) => String(alg).toUpperCase().startsWith('HS'));
      if (algorithms.length === 0) {
        hasError(
          `Config key "sso.jwtAlgorithms" must list the allowed signature algorithms (e.g. "RS256") if "${keySources[0]}" is used`,
        );
      } else if (hmacAlgorithms.length > 0) {
        hasError(
          `Config key "sso.jwtAlgorithms" must not contain the HMAC algorithms ${hmacAlgorithms.join(', ')} if "${keySources[0]}" is used - use asymmetric algorithms like "RS256" instead`,
        );
      }
    }

    const jwksUri = c.get<string>('sso.jwksUri');
    if (jwksUri) {
      const uriError = ssoKeys.checkJwksUri(jwksUri, c.get<boolean>('sso.jwksAllowInsecureHttp'));
      if (uriError) {
        hasError(`Config key "sso.jwksUri" - ${uriError}`);
      } else if (new URL(jwksUri).protocol === 'http:') {
        console.warn('Attention - unencrypted http url used to download the keys to validate external SSO JWT token');
      }
    }

    // load key here already to fail on startup and not on first login attempt
    if (c.get<string>('sso.jwtPublicKey')) {
      try {
        ssoKeys.loadPublicKey(c.get<string>('sso.jwtPublicKey'));
      } catch (e) {
        hasError(
          `Config key "sso.jwtPublicKey" is neither a PEM encoded public key nor the name of a file containing one - ${errorMessage(e)}`,
        );
      }
    }
  }

  // check if extra readonly commands is a list, warn and set to empty list if not (be safe here)
  if (!Array.isArray(c.get<unknown>('redis.extraAllowedReadOnlyCommands'))) {
    console.warn('Attention - config redis.extraAllowedReadOnlyCommands is not a list - ignoring value');
    configUtil.setPath(c, ['redis', 'extraAllowedReadOnlyCommands'], []);
  }

  // evaluate errors - exit if there are some critical ones...
  if (errCount > 0) {
    throw new Error(`Configuration invalid - ${errCount} errors found.`);
  }
}

/** Get default Redis sentinel group name from config
 *  This method checks if a string is given as input and returns this, otherwise
 *  the default value from config files is used
 *
 *  @param sentinelName possible sentinel group name to use or null
 *  @return default name from config for sentinel groups
 */
function getRedisSentinelGroupName(sentinelName?: string | null): string {
  return sentinelName || config.get<string>('redis.defaultSentinelGroup');
}

/** "host:port" (port optional) as server address, the host in lower case */
function parseServerAddress(text: string): ServerAddress {
  const [host = '', port = ''] = text.trim().split(':');
  return { host: host.toLowerCase(), port: parseInt(port) };
}

/** sorts by host (case-insensitive), then by port */
function compareServerAddresses(a: ServerAddress, b: ServerAddress): number {
  const hostA = a.host.toLowerCase();
  const hostB = b.host.toLowerCase();
  if (hostA !== hostB) return hostA < hostB ? -1 : 1;
  return a.port - b.port;
}

/** Parse a string with redis sentinel servers and ports to an objects as needed
 *  by ioredis for connections.
 *
 *  Allowed formats are:
 *  <ul>
 *    <li>comma separated list of <code>hostname:port</code> values, port is optional</li>
 *    <li>JSON-String with list of <code>hostname:port</code> string entries</li>
 *    <li>JSON-String with list of sentinel objects <code>{"host":"localhost", "port": 26379}</code>
 *  </ul>
 *
 *  The return value is a list with sentinel objects, e.g.: <code>{"host":"localhost", "port": 26379}</code>.
 *  The list is sorted (needed for easier comparison if this connection is already known)
 *
 *  @param key configuration key
 *  @param serversString string or list object to check for valid sentinel or cluster connection data
 *  @return ioredis server list as used for Sentinel or Cluster connections
 */
function parseRedisServerList(key: string, serversString: unknown): ServerAddress[] {
  if (!serversString) return [];

  // convert array entries from string to object if needed
  if (Array.isArray(serversString)) {
    return (serversString as unknown[])
      .map((entry) => (typeof entry === 'string' ? parseServerAddress(entry) : (entry as ServerAddress)))
      .sort(compareServerAddresses);
  }

  if (typeof serversString !== 'string') {
    throw new Error(
      `Invalid type for key ${key}: must be either comma separated string with server or list of strings`,
    );
  }

  try {
    const servers: ServerAddress[] = [];
    if (serversString.startsWith('[')) {
      const obj = JSON.parse(serversString) as unknown[];
      obj.forEach(function (sentinel) {
        if (typeof sentinel === 'object') servers.push(sentinel as ServerAddress);
        // throws for entries that are neither objects nor strings
        else servers.push(parseServerAddress(sentinel as string));
      });
    } else {
      // simple string, comma separated list of host:port
      const obj = serversString.split(',');
      obj.forEach(function (server) {
        if (server && server.trim()) {
          servers.push(parseServerAddress(server));
        }
      });
    }
    return servers.sort(compareServerAddresses);
  } catch (e) {
    throw new Error(`Invalid type for key ${key}: Cannot parse redis server string - ${errorMessage(e)}`, {
      cause: e,
    });
  }
}

export {
  distinct,
  errorMessage,
  decodeHTMLEntities,
  createRedisClient,
  hasDeprecatedConfig,
  getDeprecatedConfig,
  getDeprecatedConfigPath,
  deleteDeprecatedConfig,
  migrateDeprecatedConfig,
  saveConnections,
  keepInMemoryOnly,
  isInMemoryOnly,
  parseRedisHosts,
  deleteConfig,
  validateConfig,
  getRedisSentinelGroupName,
  parseRedisServerList,
};
