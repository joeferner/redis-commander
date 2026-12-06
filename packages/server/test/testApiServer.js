// API integration tests: server info, cluster nodes, connection check, redis command list

import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { startApp } from './helpers/app.js';
import { closeTestRedis, flushTestDb, redisTestConfig } from './helpers/redis.js';

// a port nothing listens on, for a connection that cannot be established
const UNUSED_PORT = 6390;

async function getJson(app, urlPath) {
  const res = await app.fetch(urlPath);
  expect(res.status, `status of ${urlPath}`).to.equal(200);
  expect(res.headers.get('content-type')).to.match(/^application\/json/);
  return res.json();
}

async function getConnectionId(app) {
  const body = await getJson(app, '/connections');
  return body.connections[0].conId;
}

/** convert the [{key, value}] list of the server info to an object */
function infoMap(serverInfo) {
  return Object.fromEntries(serverInfo.info.map((entry) => [entry.key, entry.value]));
}

describe('api: server', function () {
  let app;
  let connectionId;

  beforeAll(async function () {
    await flushTestDb();
    app = await startApp();
    connectionId = await getConnectionId(app);
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  describe('static files of the web UI', function () {
    it('serves the scripts and styles loaded by the page, including those from dependencies', async function () {
      const page = await (await app.fetch('/')).text();
      const assets = [...page.matchAll(/(?:src|href)="([^"]+\.(?:js|css|png))"/g)].map((m) => m[1]);
      // files served from node_modules (jstree, clipboard, json-viewer, ejs, dateformat)
      expect(assets).to.include.members([
        'jstree/jstree.js',
        'clipboard/clipboard.min.js',
        'json-viewer/jquery.json-viewer.js',
        'json-viewer/jquery.json-viewer.css',
        'scripts/ejs.min.js',
        'dateformat/dateformat.js',
      ]);
      for (const asset of assets) {
        const res = await app.fetch(`/${asset}`);
        expect(res.status, asset).to.equal(200);
      }
    });
  });

  describe('GET /server/info', function () {
    for (const api of ['apiv1', 'apiv2']) {
      it(`${api}: returns info of all connections`, async function () {
        const body = await getJson(app, `/${api}/server/info`);
        expect(body.data).to.have.length(1);
        const server = body.data[0];
        expect(server).to.include({
          label: 'local',
          host: redisTestConfig.host,
          port: redisTestConfig.port,
          db: redisTestConfig.db,
          connectionId: connectionId,
        });
        expect(server).to.not.have.property('disabled');
        const info = infoMap(server);
        expect(info['Redis version']).to.match(/^\d+\.\d+/);
        expect(info['Redis mode']).to.equal('standalone');
      });
    }

    it('returns the info lines in order, with humanized keys', async function () {
      const body = await getJson(app, '/apiv2/server/info');
      const keys = body.data[0].info.map((entry) => entry.key);
      expect(keys[0]).to.equal('# server');
      expect(keys.indexOf('Redis version')).to.be.above(0);
      expect(keys).to.include('# clients');
    });

    it('keeps ":" inside info values', async function () {
      const body = await getJson(app, `/apiv2/server/${encodeURIComponent(connectionId)}/info`);
      const keyspaceDb = body.data[0].info.find((entry) => entry.key === `Db${redisTestConfig.db}`);
      // flushTestDb leaves the marker key, e.g. "keys=1,expires=0,avg_ttl=0,subexpiry=0"
      expect(keyspaceDb, 'keyspace line of the test db').to.not.equal(undefined);
      expect(keyspaceDb.value).to.match(/^keys=1,/);
    });
  });

  describe('GET /apiv2/server/:connectionId/info', function () {
    it('returns info of the requested connection only', async function () {
      const body = await getJson(app, `/apiv2/server/${encodeURIComponent(connectionId)}/info`);
      expect(body.data).to.have.length(1);
      expect(body.data[0].connectionId).to.equal(connectionId);
      expect(infoMap(body.data[0])['Redis version']).to.match(/^\d+\.\d+/);
    });

    it('returns 404 for an unknown connection', async function () {
      const res = await app.fetch('/apiv2/server/R%3Aunknown%3A1%3A0/info');
      expect(res.status).to.equal(404);
      expect(await res.text()).to.equal('Not Found');
    });
  });

  describe('GET /apiv2/server/:connectionId/cluster/nodes', function () {
    it('returns an error message for a server that is not a cluster', async function () {
      const body = await getJson(app, `/apiv2/server/${encodeURIComponent(connectionId)}/cluster/nodes`);
      expect(body).to.deep.equal({ error: 'error reading cluster node info from server' });
    });

    it('returns 404 for an unknown connection', async function () {
      const res = await app.fetch('/apiv2/server/R%3Aunknown%3A1%3A0/cluster/nodes');
      expect(res.status).to.equal(404);
    });
  });

  describe('GET /connection', function () {
    for (const api of ['apiv1', 'apiv2']) {
      it(`${api}: returns true if a connection is configured`, async function () {
        expect(await getJson(app, `/${api}/connection`)).to.equal(true);
      });
    }
  });

  describe('GET /apiv2/redisCommands', function () {
    it('returns read and write commands with their arguments', async function () {
      const body = await getJson(app, '/apiv2/redisCommands');
      expect(body.data).to.include('GET key');
      expect(body.data).to.include('SET key value');
      expect(body.data).to.include('INFO [section]');
    });

    it('is not part of apiv1', async function () {
      const res = await app.fetch('/apiv1/redisCommands');
      expect(res.status).to.equal(404);
    });
  });

  describe('read-only mode', function () {
    let readOnlyApp;

    beforeAll(async function () {
      readOnlyApp = await startApp({ args: ['--read-only'] });
    });

    afterAll(async function () {
      if (readOnlyApp) await readOnlyApp.stop();
    });

    it('returns only read commands', async function () {
      const all = (await getJson(app, '/apiv2/redisCommands')).data;
      const readOnly = (await getJson(readOnlyApp, '/apiv2/redisCommands')).data;
      expect(readOnly).to.include('GET key');
      expect(readOnly).to.include('INFO [section]');
      expect(readOnly).to.not.include('SET key value');
      expect(readOnly).to.not.include('DEL key [key ...]');
      expect(readOnly.length).to.be.below(all.length);
      expect(readOnly.every((cmd) => all.includes(cmd))).to.equal(true);
    });

    it('still returns server info', async function () {
      const body = await getJson(readOnlyApp, '/apiv2/server/info');
      expect(infoMap(body.data[0])['Redis version']).to.match(/^\d+\.\d+/);
    });
  });

  describe('unreachable server', function () {
    let offlineApp;

    beforeAll(async function () {
      offlineApp = await startApp({
        connect: false,
        args: ['--redis-host', '127.0.0.1', '--redis-port', String(UNUSED_PORT), '--redis-optional'],
      });
    });

    afterAll(async function () {
      if (offlineApp) await offlineApp.stop();
    });

    it('marks the connection as disabled with its status', async function () {
      const body = await getJson(offlineApp, '/apiv2/server/info');
      expect(body.data).to.have.length(1);
      const server = body.data[0];
      expect(server).to.include({ host: '127.0.0.1', port: UNUSED_PORT, disabled: true });
      expect(server.connectionId).to.equal(`R:127.0.0.1:${UNUSED_PORT}:0`);
      expect(server.error).to.match(/^Status: /);
      expect(server).to.not.have.property('info');
    });

    it('still reports a configured connection', async function () {
      // only checks that a connection exists, not that it is connected
      expect(await getJson(offlineApp, '/apiv2/connection')).to.equal(true);
    });
  });

  describe('without any configured connection', function () {
    let defaultApp;

    beforeAll(async function () {
      defaultApp = await startApp({ connect: false, args: ['--noload'] });
    });

    afterAll(async function () {
      if (defaultApp) await defaultApp.stop();
    });

    it('adds a default connection to localhost:6379 db 0', async function () {
      const body = await getJson(defaultApp, '/apiv2/server/info');
      expect(body.data).to.have.length(1);
      expect(body.data[0]).to.include({
        label: 'local',
        host: 'localhost',
        port: 6379,
        db: 0,
        connectionId: 'R:localhost:6379:0',
      });
    });
  });
});
