// The redis-commander command: started by bin/redis-commander.js from the build (build/lib/cli.js).

import { spawn } from 'child_process';
import fs from 'fs';
import type { ConnectionOptions } from 'tls';
import { Redis } from 'ioredis';
import opener from 'opener';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { packageDir } from './packageDir.js';
import type { ConfigWithConnections, ConnectionConfig } from './types.js';
import type { ConnectionWrapper } from './connections.js';

// fix the cwd to project base dir for config loading
process.chdir(packageDir);

process.env['ALLOW_CONFIG_MUTATIONS'] = 'true';
// node-config reads the config directory when loaded: import it (and the code using it) after the setup above
const { default: nodeConfig } = await import('config');
// extendDeep() is no longer part of config.util since node-config 4.2
const { Util: configUtil } = await import('config/lib/util.js');
const myUtils = await import('./util.js');
const connectionWrapper = await import('./connections.js');
const { default: app } = await import('./app.js');

/** the config values the command line parameters overwrite (ALLOW_CONFIG_MUTATIONS is set above) */
type MutableConfig = ConfigWithConnections & {
  noSave: boolean;
  noLogData: boolean;
  ui: Record<string, unknown> & { foldingChar: string; maxHashFieldSize: number };
  redis: {
    useScan: boolean;
    readOnly: boolean;
    scanCount: number;
    rootPattern: string;
    defaultLabel: string;
  };
  server: {
    address: string;
    port: number;
    urlPrefix: string;
    trustProxy: boolean | string;
    httpAuth: { username: string; password: string; passwordHash: string };
  };
};
const config = nodeConfig as MutableConfig;

let redisConnections: ConnectionWrapper;

// yargs 18 does not find the version in package.json by itself
const { version } = JSON.parse(fs.readFileSync(`${packageDir}/package.json`, 'utf8')) as { version: string };
const parser = yargs(hideBin(process.argv)).version(version);
const args = parser
  .alias('h', 'help')
  .alias('h', '?')
  .options('redis-port', {
    // a string: Kubernetes sets REDIS_PORT (passed as --redis-port by docker/entrypoint.sh) to tcp://host:port
    type: 'string',
    describe: 'The port to find redis on.',
  })
  .options('redis-host', {
    type: 'string',
    describe: 'The host to find redis on.',
  })
  .options('redis-socket', {
    type: 'string',
    describe: 'The unix-socket to find redis on.',
  })
  .options('redis-username', {
    type: 'string',
    describe: 'The redis username.',
  })
  .options('redis-password', {
    type: 'string',
    describe: 'The redis password.',
  })
  .options('redis-db', {
    type: 'number',
    describe: 'The redis database.',
  })
  .options('redis-optional', {
    type: 'boolean',
    describe: 'Set to true if no permanent auto-reconnect shall be done if server is down.',
    default: false,
  })
  .options('sentinel-port', {
    type: 'number',
    describe: 'The port to find sentinel on.',
  })
  .options('sentinel-host', {
    type: 'string',
    describe: 'The host to find sentinel on.',
  })
  .options('sentinels', {
    type: 'string',
    describe: 'Comma separated list of sentinels with host:port.',
  })
  .options('sentinel-name', {
    type: 'string',
    describe: 'The sentinel group name to use.',
  })
  .options('sentinel-username', {
    type: 'string',
    describe: 'The sentinel username to use.',
  })
  .options('sentinel-password', {
    type: 'string',
    describe: 'The sentinel password to use.',
  })
  .options('clusters', {
    type: 'string',
    describe: 'Comma separated list of redis cluster server with host:port.',
  })
  .options('is-cluster', {
    // names-with-dash are automatically converted to namesWithDash too
    type: 'boolean',
    describe: 'Flag to use parameter from redis-host and redis-port as Redis cluster member',
    default: false,
  })
  .options('cluster-no-tls-validation', {
    type: 'boolean',
    describe: 'Flag to disable tls host name validation within cluster node communication (needed for AWS)',
    default: false,
  })
  .options('redis-tls', {
    type: 'boolean',
    describe: 'Use TLS for connection to redis server. Required for TLS connections.',
    default: false,
  })
  .options('redis-tls-ca-cert', {
    type: 'string',
    describe: 'Use PEM-style CA certificate key for connection to redis server. Requires "redis-tls=true"',
  })
  .options('redis-tls-ca-cert-file', {
    type: 'string',
    describe:
      'File path to PEM-style CA certificate key for connection to redis server. Requires "redis-tls=true", Overrides "redis-tls-ca-cert" if set too.',
  })
  .options('redis-tls-cert', {
    type: 'string',
    describe: 'Use PEM-style public key for connection to redis server. Requires "redis-tls=true"',
  })
  .options('redis-tls-cert-file', {
    type: 'string',
    describe:
      'File path to PEM-style public key for connection to redis server. Requires "redis-tls=true", Overrides "redis-tls-cert" if set too.',
  })
  .options('redis-tls-key', {
    type: 'string',
    describe: 'Use PEM-style private key for connection to redis server. Requires "redis-tls=true"',
  })
  .options('redis-tls-key-file', {
    type: 'string',
    describe:
      'File path PEM-style private key for connection to redis server. Requires "redis-tls=true", Overrides "redis-tls-key" if set too.',
  })
  .options('redis-tls-server-name', {
    type: 'string',
    describe:
      'Server name to confirm client connection. Server name for the SNI (Server Name Indication) TLS extension. Requires "redis-tls=true"',
  })
  .options('sentinel-tls', {
    type: 'boolean',
    describe:
      'Enable TLS for sentinel mode. If no special "sentinel-tls-*" option is defined the redis TLS settings are reused ("redis-tls-*"). Required for TLS sentinel connections.',
    default: false,
  })
  .options('sentinel-tls-ca-cert', {
    type: 'string',
    describe: 'Use PEM-style CA certificate key for connection to sentinel. Requires "sentinel-tls=true"',
  })
  .options('sentinel-tls-ca-cert-file', {
    type: 'string',
    describe:
      'File path to PEM-style CA certificate key for connection to sentinel. Requires "sentinel-tls=true", Overrides "sentinel-tls-ca-cert" if set too.',
  })
  .options('sentinel-tls-cert', {
    type: 'string',
    describe: 'Use PEM-style public key for connection to sentinel. Requires "sentinel-tls=true"',
  })
  .options('sentinel-tls-cert-file', {
    type: 'string',
    describe:
      'File path to PEM-style public key for connection to sentinel. Requires "sentinel-tls=true", Overrides "sentinel-tls-cert" if set too.',
  })
  .options('sentinel-tls-key', {
    type: 'string',
    describe: 'Use PEM-style private key for connection to sentinel. Requires "sentinel-tls=true"',
  })
  .options('sentinel-tls-key-file', {
    type: 'string',
    describe:
      'File path to PEM-style private key for connection to sentinel. Requires "sentinel-tls=true", Overrides "sentinel-tls-key" if set too.',
  })
  .options('sentinel-tls-server-name', {
    type: 'string',
    describe:
      'Server name to confirm client connection. Server name for the SNI (Server Name Indication) TLS extension. Requires "sentinel-tls=true"',
  })
  .options('insecure-certificate', {
    type: 'boolean',
    describe:
      'Disable certificate check for all certificates (Redis, Sentinel, Cluster). Should not be used in production!',
    default: false,
  })
  .options('noload', {
    alias: 'nl',
    type: 'boolean',
    describe: 'Do not load connections from config.',
  })
  .options('clear-config', {
    alias: 'cc',
    type: 'boolean',
    describe: 'Clear configuration file.',
  })
  .options('migrate-config', {
    type: 'boolean',
    describe: 'Migrate old configuration file in $HOME to new style.',
  })
  .options('test', {
    alias: 't',
    type: 'boolean',
    describe: 'Test final configuration (file, env-vars, command line).',
  })
  .options('open', {
    // open local web-browser to connect to web ui on startup of server daemon too
    type: 'boolean',
    default: false,
    describe: 'Open web-browser with Redis-Commander.',
  })

  // following cli params have equivalent within config file as default
  .options('redis-label', {
    type: 'string',
    describe: 'The label to display for the connection.',
    default: config.get<string>('redis.defaultLabel'),
  })
  .options('read-only', {
    type: 'boolean',
    describe: 'Start app in read-only mode.',
    default: config.get<boolean>('redis.readOnly'),
  })
  .options('http-auth-username', {
    alias: 'http-u',
    type: 'string',
    describe: 'The http authorisation username.',
    default: config.get<string>('server.httpAuth.username'),
  })
  .options('http-auth-password', {
    alias: 'http-p',
    type: 'string',
    describe: 'The http authorisation password.',
    default: config.get<string>('server.httpAuth.password'),
  })
  .options('http-auth-password-hash', {
    alias: 'http-h',
    type: 'string',
    describe: 'The http authorisation password hash.',
    default: config.get<string>('server.httpAuth.passwordHash'),
  })
  .options('address', {
    alias: 'a',
    type: 'string',
    describe: 'The address to run the server on.',
    default: config.get<string>('server.address'),
  })
  .options('port', {
    alias: 'p',
    type: 'number',
    describe: 'The port to run the server on.',
    default: config.get<number>('server.port'),
  })
  .options('url-prefix', {
    alias: 'u',
    type: 'string',
    describe: 'The url prefix to respond on.',
    default: config.get<string>('server.urlPrefix'),
  })
  .options('trust-proxy', {
    type: 'boolean',
    describe: 'App is run behind proxy (enable Express "trust proxy").',
    default: config.get<boolean>('server.trustProxy'),
  })
  .options('max-hash-field-size', {
    type: 'number',
    describe: 'The max number of bytes for a hash field before you must click to view it.',
    default: config.get<number>('ui.maxHashFieldSize'),
  })
  .options('nosave', {
    alias: 'ns',
    type: 'boolean',
    describe: 'Do not save new connections to config file.',
    default: config.get<boolean>('noSave'),
  })
  .options('no-log-data', {
    // through no-  this is a negated param, if set args[log-data]=true
    // internal handling of yargs is different to nosave (without "-")
    type: 'boolean',
    describe: 'Do not log data values from redis store.',
    default: config.get<boolean>('noLogData'),
  })
  .options('folding-char', {
    alias: 'fc',
    type: 'string',
    describe: 'Character to fold keys at for tree view.',
    default: config.get<string>('ui.foldingChar'),
  })
  .options('root-pattern', {
    alias: 'rp',
    type: 'string',
    describe: 'Default root pattern for redis keys.',
    default: config.get<string>('redis.rootPattern'),
  })
  .options('use-scan', {
    alias: 'sc',
    type: 'boolean',
    describe: 'Use SCAN instead of KEYS.',
    default: config.get<boolean>('redis.useScan'),
  })
  .options('scan-count', {
    type: 'number',
    describe: 'The size of each separate scan.',
    default: config.get<number>('redis.scanCount'),
  })
  .check(function (value) {
    switch (value['folding-char']) {
      case '&':
      case '?':
      case '*':
        throw new Error('Characters &, ? and * are not allowed for param folding-char!');
    }

    // parser special handling of params starting with "no-"
    // it adds new field without "no-" and set this to "false"
    if (typeof value['log-data'] !== 'undefined') value['no-log-data'] = !value['log-data'];

    // now write back all values into config object to overwrite defaults with cli params
    config.noSave = value['nosave'];
    config.noLogData = value['no-log-data'];
    config.ui.foldingChar = value['folding-char'];
    config.ui.maxHashFieldSize = value['max-hash-field-size'];
    config.redis.useScan = value['use-scan'];
    config.redis.readOnly = value['read-only'];
    config.redis.scanCount = value['scan-count'];
    config.redis.rootPattern = value['root-pattern'];
    config.redis.defaultLabel = value['redis-label'];
    config.server.address = value['address'];
    config.server.port = value['port'];
    config.server.urlPrefix = value['url-prefix'];
    config.server.trustProxy = value['trust-proxy'];
    config.server.httpAuth.username = value['http-auth-username'];
    config.server.httpAuth.password = value['http-auth-password'];
    config.server.httpAuth.passwordHash = value['http-auth-password-hash'];
    return true;
  })
  .usage('Usage: $0 [options]')
  .wrap(parser.terminalWidth())
  .parseSync();

if (args.help) {
  parser.help();
  process.exit(-1);
}

// var to distinguish between commands that exit right after doing some stuff
// and other to startup http server
let startServer = true;

if (args['migrate-config']) {
  startServer = false;
  void myUtils.migrateDeprecatedConfig().then(() => process.exit());
}

if (args['clear-config']) {
  startServer = false;
  void clearConfig();
}

if (args['test']) {
  startServer = false;
  try {
    myUtils.validateConfig();
    console.log('Configuration created from files, env-vars and command line is valid.');
    process.exit(0);
  } catch (e) {
    console.error(myUtils.errorMessage(e));
    process.exit(2);
  }
}

if (startServer) {
  console.log(
    `Starting with NODE_ENV=${process.env['NODE_ENV']} and config NODE_APP_INSTANCE=${process.env['NODE_APP_INSTANCE']}`,
  );
  // check if old deprecated config exists and merge into current one
  if (myUtils.hasDeprecatedConfig()) {
    console.log('==================================================================================================');
    console.log('DEPRECATION WARNING: Old style configuration file found at ' + myUtils.getDeprecatedConfigPath());
    console.log('  Please delete file or migrate to new format calling app with "--migrate-config" parameter');
    console.log('==================================================================================================');

    myUtils
      .getDeprecatedConfig()
      .catch((err: unknown) => {
        console.log('Failed to read the old style configuration file: ' + myUtils.errorMessage(err));
        return undefined;
      })
      .then((oldConfig) => {
        // old config only contains some ui parameters or connection definitions
        config.ui = configUtil.extendDeep(config.ui, oldConfig?.ui) as MutableConfig['ui'];
        if (Array.isArray(oldConfig?.connections) && oldConfig.connections.length > 0) {
          (oldConfig.connections as ConnectionConfig[]).forEach(function (cfg) {
            if (!connectionWrapper.containsConnection(config.connections, cfg)) {
              config.connections.push(cfg);
            }
          });
        }
        startAllConnections();
      })
      .catch((err: unknown) => {
        console.error(err);
        process.exit(2);
      });
  } else {
    startAllConnections();
  }
}

// ==============================================
// end main program / special cli param handling
// functions below...

/** the parsed command line parameters */
type Args = typeof args;

/** TLS options of the command line parameters "<prefix>-ca-cert(-file)", "<prefix>-cert(-file)",
 *  "<prefix>-key(-file)" and "<prefix>-server-name"; a file overrides the value given directly
 *
 *  @return the TLS options, undefined if none of these parameters is set
 */
function tlsOptionsFromArgs(argList: Args, prefix: 'redis-tls' | 'sentinel-tls'): ConnectionOptions | undefined {
  const caFile = argList[`${prefix}-ca-cert-file`];
  const ca = argList[`${prefix}-ca-cert`];
  const certFile = argList[`${prefix}-cert-file`];
  const cert = argList[`${prefix}-cert`];
  const keyFile = argList[`${prefix}-key-file`];
  const key = argList[`${prefix}-key`];
  const serverName = argList[`${prefix}-server-name`];
  if (!(caFile || ca || certFile || cert || keyFile || key || serverName)) return undefined;

  const tls: ConnectionOptions = {};
  if (caFile) {
    tls.ca = fs.readFileSync(caFile);
  } else if (ca) {
    tls.ca = ca;
  }

  if (certFile) {
    tls.cert = fs.readFileSync(certFile);
  } else if (cert) {
    tls.cert = cert;
  }

  if (keyFile) {
    tls.key = fs.readFileSync(keyFile);
  } else if (key) {
    tls.key = key;
  }

  if (serverName) {
    tls.servername = serverName;
  }
  return tls;
}

/** function to check command line arguments given if the contain vaid informations for an redis connection
 *  Some params like port and db are check if they are valid values (if set), otherwise the entire program will exit
 *  with an error message.
 *
 * @param argList object of params as given on command line as parsed by yargs
 * @return returns "null" if no usable connection data are found, an object to feed into redis client
 *   otherwise to create a new connection.
 */
function createConnectionObjectFromArgs(argList: Args): ConnectionConfig | null {
  // check if ports and dbIndex given are valid, must be done here as redis connection params from cli are not added
  // to config object and tested later together with everything else from config
  const checkPortInvalid = function (portString: string | number | undefined, paramName: string): boolean {
    if (portString) {
      if (Number.isNaN(portString) || !Number.isInteger(Number(portString))) {
        console.error(`value given for "${paramName}" is invalid - must be an integer number`);
        return true;
      } else if (Number(portString) < 1 || Number(portString) > 65535) {
        console.error(`value given for "${paramName}" is invalid - must be an integer number between 1 and 65535`);
        return true;
      }
    }
    return false;
  };
  const checkDbIndexInvalid = function (dbString: number | undefined, paramName: string): boolean {
    if (dbString) {
      if (Number.isNaN(dbString) || !Number.isInteger(dbString)) {
        console.error(`value given for "${paramName}" is invalid - must be an integer number`);
        return true;
      } else if (dbString < 0) {
        console.error(`value given for "${paramName}" is invalid - must be an positiv integer number`);
        return true;
      }
    }
    return false;
  };
  // sometimes redis_port is automatically set to something like 'tcp://10.2.3.4:6379'
  // (Kubernetes for a service named "redis"), parse this and update args accordingly
  const redisPortArg = argList['redis-port'];
  if (typeof redisPortArg === 'string' && redisPortArg.startsWith('tcp://')) {
    console.log('Found long tcp port descriptor with hostname in redis-port param, parse this as host and port value');
    const parts = redisPortArg.split(':');
    argList['redis-port'] = parts[2];
    argList['redis-host'] = (parts[1] ?? '').substring(2);
  }
  // now some validity checks - exits on failure with error message
  if (
    checkPortInvalid(argList['redis-port'], 'redis-port') ||
    checkPortInvalid(argList['sentinel-port'], 'sentinel-port') ||
    checkDbIndexInvalid(argList['redis-db'], 'redis-db')
  ) {
    process.exit(1);
  }

  // now create connection object if enough params are set
  if (!(
    argList['clusters'] ||
    argList['sentinel-host'] ||
    argList['sentinels'] ||
    argList['redis-host'] ||
    argList['redis-port'] ||
    argList['redis-socket'] ||
    argList['redis-username'] ||
    argList['redis-password'] ||
    argList['redis-db']
  )) {
    return null;
  }
  const db = parseInt(String(argList['redis-db']));
  const connObj: ConnectionConfig = {
    label: config.get<string>('redis.defaultLabel'),
    dbIndex: Number.isNaN(db) ? 0 : db,
    username: argList['redis-username'] || null,
    password: argList['redis-password'] || '',
    connectionName: config.get<string>('redis.connectionName'),
    optional: argList['redis-optional'],
    clusterNoTlsValidation: argList['cluster-no-tls-validation'],
  };

  if (argList['redis-socket']) {
    connObj.path = argList['redis-socket'];
  } else {
    connObj.host = argList['redis-host'] || 'localhost';
    connObj.port = parseInt(String(argList['redis-port'] || 6379));
    connObj.isCluster = argList['is-cluster'];
    connObj.sentinelUsername = argList['sentinel-username'] || null;
    connObj.sentinelPassword = argList['sentinel-password'] || '';
    if (argList['sentinels']) {
      connObj.sentinels = myUtils.parseRedisServerList('--sentinels', argList['sentinels']);
      connObj.sentinelName = myUtils.getRedisSentinelGroupName(argList['sentinel-name']);
    } else if (argList['sentinel-host']) {
      connObj.sentinels = myUtils.parseRedisServerList(
        '--sentinel-host or --sentinel-port',
        argList['sentinel-host'] + ':' + argList['sentinel-port'],
      );
      connObj.sentinelName = myUtils.getRedisSentinelGroupName(argList['sentinel-name']);
    } else if (argList['clusters']) {
      connObj.clusters = myUtils.parseRedisServerList('--clusters', argList['clusters']);
    }
  }

  let redisTLS: ConnectionOptions | undefined;
  if (argList['redis-tls']) {
    // either basic tls support some special certs set and added to the tls config object
    redisTLS = tlsOptionsFromArgs(argList, 'redis-tls') ?? {};
    if (argList['insecure-certificate']) {
      redisTLS.rejectUnauthorized = false;
    }
    connObj.tls = redisTLS;
  }

  // either set 'sentinel-tls' to a boolean value to reuse same tls settings as defined for Redis server
  // for Sentinel connections too
  // or use 'sentinel-tls' with optional 'sentinel-tls-*' settings to define some independent tls settings and
  // certificates to use and not reuse config for Redis server
  if (argList['sentinel-tls']) {
    connObj.enableTLSForSentinelMode = true;
    // either basic tls or complex tls support for sentinels, same meaning as for redis server itself
    const sentinelTLS = tlsOptionsFromArgs(argList, 'sentinel-tls');
    if (sentinelTLS) {
      connObj.sentinelTLS = sentinelTLS;
    } else {
      // fallback if no special sentinel settings are defined - reuse redis one
      connObj.sentinelTLS = redisTLS;
      if (redisTLS && argList['insecure-certificate']) {
        redisTLS.rejectUnauthorized = false;
      }
    }
  }
  return connObj;
}

/** deletes the config files written by redis commander and restarts the app (--clear-config) */
async function clearConfig(): Promise<void> {
  await myUtils.deleteDeprecatedConfig().catch(() => {
    console.log('Failed to delete existing deprecated config file.');
  });
  await myUtils.deleteConfig('local').catch(() => {
    console.log('Failed to delete existing local.json config file.');
  });
  await myUtils.deleteConfig('connections').catch(() => {
    console.log('Failed to delete existing local-<hostname>.json config file.');
  });

  // now restart app to reload config files and reapply env vars and cli params
  const processArgs = process.argv.slice(1);
  processArgs.splice(processArgs.indexOf('--clear-config'), 1);
  const subprocess = spawn(process.argv[0] ?? process.execPath, processArgs, { detached: true });
  subprocess.unref();
  process.exit();
}

/** keys() of ioredis replaced with SCAN (config redis.useScan): all keys matching the pattern */
async function scanKeys(redis: Redis, pattern: string): Promise<string[]> {
  let keys: string[] = [];
  let cursor = '0';
  do {
    const [nextCursor, curKeys] = await redis.scan(
      cursor,
      'MATCH',
      pattern,
      'COUNT',
      config.get<number>('redis.scanCount'),
    );
    keys = keys.concat(curKeys);
    cursor = nextCursor;
  } while (Number(cursor) !== 0);
  return keys;
}

/** function to start all confugred connections from config and command line
 */
function startAllConnections(): void {
  try {
    myUtils.validateConfig();
  } catch (e) {
    console.error(myUtils.errorMessage(e));
    process.exit(2);
  }
  // create new singleton object to hold all connections
  redisConnections = connectionWrapper.setConnectionList([]);

  // exit with code 0 on "docker stop", kill and Ctrl+C (also needed to write test coverage data,
  // Node.js does not write it if the process is ended by a signal)
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, function () {
      console.log(`${signal} received, closing Redis connections and exiting`);
      redisConnections.getList().forEach((client) => client.disconnect());
      process.exit(0);
    });
  }

  // redefine keys method before connections are started
  if (config.get<boolean>('redis.useScan')) {
    console.log('Using scan instead of keys');
    Object.defineProperty(Redis.prototype, 'keys', {
      value: function (this: Redis, pattern: string): Promise<string[]> {
        return scanKeys(this, pattern);
      },
    });
  }

  // the connections of the env var REDIS_HOSTS and of the cli params (redis-host, redis-port, ...) are kept in memory
  // only, never saved: their passwords are not written to disk (#602), they are created again on every start. A saved
  // copy of one (older versions saved them) is replaced, the config is saved again without it.
  // set in addInMemoryConnection(): `as boolean` keeps TypeScript from narrowing it to false
  let savedCopyReplaced = false as boolean;
  const addInMemoryConnection = (connection: ConnectionConfig): void => {
    myUtils.keepInMemoryOnly(connection);
    const saved = connectionWrapper.findConnection(config.connections, connection);
    if (saved) {
      connectionWrapper.replaceConnection(config.connections, saved, connection);
      if (!myUtils.isInMemoryOnly(saved)) savedCopyReplaced = true;
    } else {
      config.connections.push(connection);
    }
  };

  const redisHosts = process.env['REDIS_HOSTS'];
  if (redisHosts) {
    let hostConnections;
    try {
      hostConnections = myUtils.parseRedisHosts(redisHosts);
    } catch (err) {
      console.error(myUtils.errorMessage(err));
      process.exit(1);
    }
    console.log(`Using ${hostConnections.length} connection(s) of REDIS_HOSTS`);
    hostConnections.forEach(addInMemoryConnection);
  }

  // the connection of the cli params is connected first, then the ones of the config (startDefaultConnections())
  let client;
  const newDefault = createConnectionObjectFromArgs(args);
  if (newDefault) {
    client = myUtils.createRedisClient(newDefault);
    redisConnections.push(client);
    redisConnections.setUpConnection(client);
    addInMemoryConnection(newDefault);
  } else if (config.connections.length === 0) {
    // fallback to localhost if nothing else configured
    client = myUtils.createRedisClient({
      label: config.get<string>('redis.defaultLabel'),
      host: 'localhost',
      port: 6379,
      dbIndex: 0,
    });
    redisConnections.push(client);
    redisConnections.setUpConnection(client);
  }

  if (savedCopyReplaced && !config.get<boolean>('noSave')) {
    myUtils.saveConnections(config).catch((err: unknown) => {
      console.log('Problem saving connection config.');
      console.error(err);
    });
  }

  // now start all default connections (if not same as one given via command line)...
  startDefaultConnections(config.connections);
  startWebApp();

  // wait a bit before starting browser to let http server start
  if (args['open']) {
    setTimeout(function () {
      opener(`http://${browserAddress()}:${config.get<number>('server.port')}`);
    }, 1000);
  }
}

function startDefaultConnections(connections: ConnectionConfig[] | undefined): void {
  if (connections && Array.isArray(connections)) {
    connections.forEach(function (connection) {
      if (!redisConnections.containsConnection(connection)) {
        const client = myUtils.createRedisClient(connection);
        redisConnections.push(client);
        redisConnections.setUpConnection(client);
      }
    });
  }
}

/** the address to open in a browser: default ip 0.0.0.0 and ipv6 equivalent cannot be opened with browser,
 *  127.0.0.1 is used instead (may search for first non-localhost address of server instead...) */
function browserAddress(): string {
  const address = config.get<string>('server.address');
  return address !== '0.0.0.0' && address !== '::' ? address : '127.0.0.1';
}

function startWebApp(): void {
  const urlPrefix = config.get<string>('server.urlPrefix');
  console.log('No Save: ' + config.get<boolean>('noSave'));
  const appInstance = app(redisConnections);

  appInstance.listen(config.get<number>('server.port'), config.get<string>('server.address'), function (err) {
    // Express 5 passes errors of the server (e.g. port in use) to this callback instead of throwing them
    if (err) {
      console.error(
        `Cannot listen on ${config.get<string>('server.address')}:${config.get<number>('server.port')}`,
        err,
      );
      process.exit(1);
    }
    console.log(`listening on ${config.get<string>('server.address')}:${config.get<number>('server.port')}`);

    if (urlPrefix) console.log(`using url prefix ${urlPrefix}`);
    const url = `http://${browserAddress()}:${config.get<number>('server.port')}${urlPrefix}`;
    console.log(`access with browser at ${url}`);
  });
}
