// API v3 integration tests of the ServerController: server info, cluster nodes, commands for the CLI autocomplete;
// and unit tests of the parsing of "info" and "cluster nodes"

import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { ServerController } from '../build/lib/api/controllers/server.js';
import { parseInfo } from '../build/lib/services/server.js';
import { startApp } from './helpers/app.js';
import { closeTestRedis, flushTestDb, redisTestConfig } from './helpers/redis.js';

// a port nothing listens on, for a connection that cannot be established
const UNUSED_PORT = 6390;
const testConnId = `R:${redisTestConfig.host}:${redisTestConfig.port}:${redisTestConfig.db}`;

async function getJson(app, urlPath) {
  const res = await app.fetch(urlPath);
  expect(res.status, `status of ${urlPath}`).to.equal(200);
  return res.json();
}

/** expects a Problem Details response, returns its body */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  return res.json();
}

/** the value of a field of a section of the info */
function field(info, section, key) {
  return info.sections.find((s) => s.name === section)?.fields.find((f) => f.key === key)?.value;
}

describe('API v3 server', function () {
  let app;

  beforeAll(async function () {
    await flushTestDb();
    app = await startApp();
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  describe('GET /api/v3/servers', function () {
    it('returns the info of all connections, by section with the keys of Redis', async function () {
      const servers = await getJson(app, '/api/v3/servers');
      expect(servers).to.have.length(1);
      const [server] = servers;
      expect(server).to.include({ connectionId: testConnId, label: 'local', available: true });
      expect(server).to.not.have.property('error');
      expect(server).to.not.have.property('cluster');
      expect(server.sections.map((s) => s.name)).to.include.members(['Server', 'Clients', 'Memory', 'Keyspace']);
      expect(field(server, 'Server', 'redis_version')).to.match(/^\d+\.\d+/);
      expect(field(server, 'Server', 'tcp_port')).to.equal(String(redisTestConfig.port));
    });
  });

  describe('GET /api/v3/servers/{connectionId}', function () {
    it('returns the info of the connection', async function () {
      const server = await getJson(app, `/api/v3/servers/${encodeURIComponent(testConnId)}`);
      expect(server).to.include({ connectionId: testConnId, available: true });
      expect(field(server, 'Server', 'redis_mode')).to.equal('standalone');
    });

    it('answers 404 for an unknown connection', async function () {
      const body = await expectProblem(await app.fetch('/api/v3/servers/R%3Aunknown%3A1%3A0'), 404);
      expect(body.detail).to.equal('No connection R:unknown:1:0');
    });
  });

  describe('GET /api/v3/servers/{connectionId}/cluster-nodes', function () {
    it('answers 409 for a server that is not a cluster', async function () {
      const res = await app.fetch(`/api/v3/servers/${encodeURIComponent(testConnId)}/cluster-nodes`);
      expect((await expectProblem(res, 409)).detail).to.match(/^Cannot read the cluster nodes: ERR .*cluster/i);
    });

    it('answers 404 for an unknown connection', async function () {
      await expectProblem(await app.fetch('/api/v3/servers/R%3Aunknown%3A1%3A0/cluster-nodes'), 404);
    });
  });

  describe('GET /api/v3/commands', function () {
    it('returns read and write commands with their arguments', async function () {
      const commands = await getJson(app, '/api/v3/commands');
      expect(commands).to.include.members(['GET key', 'SET key value']);
    });

    it('returns only read commands in read-only mode, the info is still available', async function () {
      const readOnlyApp = await startApp({ args: ['--read-only'] });
      try {
        const commands = await getJson(readOnlyApp, '/api/v3/commands');
        expect(commands).to.include('GET key');
        expect(commands.some((c) => c.startsWith('SET '))).to.equal(false);
        expect((await getJson(readOnlyApp, '/api/v3/servers'))[0].available).to.equal(true);
      } finally {
        await readOnlyApp.stop();
      }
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

    it('is in the list as unavailable with its status', async function () {
      const [server] = await getJson(offlineApp, '/api/v3/servers');
      expect(server).to.include({ connectionId: `R:127.0.0.1:${UNUSED_PORT}:0`, available: false });
      expect(server.error).to.match(/^Status: /);
      expect(server.sections).to.deep.equal([]);
    });
  });

  it('requires a session token with http auth', async function () {
    const securedApp = await startApp({ args: ['--http-auth-username', 'admin', '--http-auth-password', 'pw'] });
    try {
      for (const path of ['/api/v3/servers', `/api/v3/servers/${encodeURIComponent(testConnId)}`, '/api/v3/commands']) {
        await expectProblem(await securedApp.fetch(path), 401);
      }
    } finally {
      await securedApp.stop();
    }
  });
});

describe('API v3 server parsing', function () {
  it('parses "info" into sections, values may contain ":"', function () {
    const text =
      '# Server\r\nredis_version:7.2.4\r\nexecutable:/usr/bin/redis-server\r\n\r\n# Keyspace\r\ndb0:keys=1,expires=0\r\n';
    expect(parseInfo(text)).to.deep.equal([
      {
        name: 'Server',
        fields: [
          { key: 'redis_version', value: '7.2.4' },
          { key: 'executable', value: '/usr/bin/redis-server' },
        ],
      },
      { name: 'Keyspace', fields: [{ key: 'db0', value: 'keys=1,expires=0' }] },
    ]);
    // "cluster info" has no section header
    expect(parseInfo('cluster_state:ok\r\ncluster_slots_assigned:16384\r\n')).to.deep.equal([
      {
        name: '',
        fields: [
          { key: 'cluster_state', value: 'ok' },
          { key: 'cluster_slots_assigned', value: '16384' },
        ],
      },
    ]);
  });

  it('maps "cluster nodes" to nodes with flags, master and slots', async function () {
    const nodes =
      '07c37dfeb235213a872192d90877d0cd55635b91 127.0.0.1:30004@31004,host-4 slave e7d1eecce10fd6bb5eb35b9f99a514335d9ba9ca 0 1426238317239 4 connected\n' +
      'e7d1eecce10fd6bb5eb35b9f99a514335d9ba9ca 127.0.0.1:30001@31001 myself,master - 0 0 1 connected 0-5460 5462\n';
    const connection = { cluster: async () => nodes };
    expect(await new ServerController().listClusterNodes(connection)).to.deep.equal([
      {
        id: '07c37dfeb235213a872192d90877d0cd55635b91',
        address: '127.0.0.1:30004@31004,host-4',
        flags: ['slave'],
        master: 'e7d1eecce10fd6bb5eb35b9f99a514335d9ba9ca',
        pingSent: 0,
        pongReceived: 1426238317239,
        configEpoch: 4,
        linkState: 'connected',
        slots: [],
      },
      {
        id: 'e7d1eecce10fd6bb5eb35b9f99a514335d9ba9ca',
        address: '127.0.0.1:30001@31001',
        flags: ['myself', 'master'],
        pingSent: 0,
        pongReceived: 0,
        configEpoch: 1,
        linkState: 'connected',
        slots: ['0-5460', '5462'],
      },
    ]);
  });
});
