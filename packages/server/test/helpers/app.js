// Starts redis-commander as a separate process on a free port, connected to the test Redis database.
// The tests only talk to it over HTTP, so they do not depend on the internal structure of the server.
//
//   const app = await startApp();               // options: { args: [...], env: {...} }
//   const res = await app.fetch('/apiv2/server/info');
//   await app.stop();
//
// Each app gets its own temporary config dir with only the default config files, and an environment
// without the caller's env vars, so neither local config files nor env vars like PORT change the tests.

import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { redisTestConfig } from './redis.js';

const ROOT_DIR = path.join(import.meta.dirname, '..', '..');
const STARTUP_TIMEOUT_MS = 15000;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function createConfigDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redis-commander-test-'));
  for (const file of ['default.json', 'custom-environment-variables.json']) {
    fs.copyFileSync(path.join(ROOT_DIR, 'config', file), path.join(dir, file));
  }
  return dir;
}

/**
 * Start redis-commander.
 * @param {object} [options]
 * @param {string[]} [options.args] extra command line arguments
 * @param {object} [options.env] extra env vars, e.g. HTTP_USER / HTTP_PASSWORD
 * @param {boolean} [options.connect=true] connect to the test Redis database
 * @param {string} [options.urlPrefix] url prefix (--url-prefix), the startup check uses it too
 * @param {Object<string, object>} [options.configFiles] more config files for the config dir, name and content
 * @returns {Promise<{port: number, baseUrl: string, configDir: string, fetch: Function, log: Function, stop: Function}>}
 */
async function startApp(options = {}) {
  const port = await getFreePort();
  const configDir = createConfigDir();
  for (const [name, content] of Object.entries(options.configFiles || {})) {
    fs.writeFileSync(path.join(configDir, name), JSON.stringify(content));
  }
  const args = [path.join(ROOT_DIR, 'bin', 'redis-commander.js'), '--address', '127.0.0.1', '--port', String(port)];
  if (options.connect !== false) {
    args.push(
      '--redis-host',
      redisTestConfig.host,
      '--redis-port',
      String(redisTestConfig.port),
      '--redis-db',
      String(redisTestConfig.db),
    );
  }
  if (options.urlPrefix) args.push('--url-prefix', options.urlPrefix);
  args.push(...(options.args || []));

  const env = {
    PATH: process.env.PATH,
    HOME: configDir,
    NODE_ENV: 'test',
    NODE_CONFIG_DIR: configDir,
    // set by c8: write coverage data of the app process too
    ...(process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {}),
    ...(options.env || {}),
  };
  const child = spawn(process.execPath, args, { cwd: ROOT_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const exited = new Promise((resolve) => child.once('exit', resolve));

  const baseUrl = `http://127.0.0.1:${port}`;
  const app = {
    port,
    baseUrl,
    configDir,
    /** fetch relative to the app url, e.g. app.fetch('/apiv2/server/info') */
    fetch: (urlPath, init) => fetch(baseUrl + urlPath, init),
    /** everything the app wrote to stdout and stderr */
    log: () => output,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
        await exited;
        clearTimeout(timer);
      }
      fs.rmSync(configDir, { recursive: true, force: true });
    },
  };

  // wait until the http server answers (the static /healthcheck file) or the process exits
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  for (;;) {
    if (child.exitCode !== null) {
      await app.stop();
      throw new Error(`redis-commander exited with code ${child.exitCode} during startup:\n${output}`);
    }
    try {
      const res = await fetch(`${baseUrl}${options.urlPrefix || ''}/healthcheck`);
      if (res.ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      await app.stop();
      throw new Error(`redis-commander did not start within ${STARTUP_TIMEOUT_MS} ms:\n${output}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return app;
}

export { startApp };
