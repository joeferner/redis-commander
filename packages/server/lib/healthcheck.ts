// The healthcheck command: started by bin/healthcheck.js from the build (build/lib/healthcheck.js).

import fs from 'fs';
import http from 'http';
import path from 'path';
import { packageDir } from './packageDir.js';

// fix the cwd to project base dir for config loading
process.chdir(packageDir);

// same check as docker/entrypoint.sh: if the config directory is not writable (read-only root filesystem)
// the entrypoint runs redis-commander with a copy of the config files inside RUNTIME_CONFIG_DIR
const configDir = process.env['NODE_CONFIG_DIR'] || path.join(process.cwd(), 'config');
const runtimeConfigDir = process.env['RUNTIME_CONFIG_DIR'] || '/tmp/redis-commander/config';
try {
  fs.accessSync(configDir, fs.constants.W_OK);
} catch {
  if (fs.existsSync(runtimeConfigDir)) process.env['NODE_CONFIG_DIR'] = runtimeConfigDir;
}

process.env['ALLOW_CONFIG_MUTATIONS'] = 'true';
// node-config reads the config directory when loaded: import it (and the code using it) after the setup above
const { default: config } = await import('config');
const util = await import('./util.js');

// will fail if config is invalid - than redis commander itself cannot run too, therefore healthcheck would fail also
// needed to fix potential problems with port/urlPrefix and so on
try {
  util.validateConfig();
} catch (e) {
  console.error(util.errorMessage(e));
  process.exit(1);
}

let host = config.get<string>('server.address');
if (!host || host === '0.0.0.0' || host === '::') host = '127.0.0.1';
const port = config.get<number>('server.port');
const urlPrefix = config.get<string>('server.urlPrefix');

http
  .get(`http://${host}:${port}${urlPrefix}/healthcheck`, (resp) => {
    let data = '';

    resp.on('data', (chunk: Buffer) => {
      data += chunk.toString();
    });

    // The whole response has been received. Print out the result.
    resp.on('end', () => {
      if (data.trim() === 'ok') process.exit(0);
      else {
        console.log('got unexpected response from server: ' + data);
        process.exit(1);
      }
    });
  })
  .on('error', (err) => {
    console.log('error connection to server: ' + err.message);
    process.exit(1);
  });
