// API v3 integration tests of the ConfigController (settings of the web UI) and the session header in the auth status

import { describe, it, afterEach, expect } from 'vitest';
import { jsonViewTypes } from '../build/lib/api/controllers/config.js';
import { startApp } from './helpers/app.js';

describe('API v3 config', function () {
  let app;

  afterEach(async function () {
    if (app) await app.stop();
    app = null;
  });

  it('returns the settings of the web UI', async function () {
    app = await startApp();
    const res = await app.fetch('/api/v3/config');
    expect(res.status).to.equal(200);
    expect(await res.json()).to.deep.equal({
      sidebarWidth: 250,
      locked: false,
      cliHeight: 320,
      cliOpen: false,
      foldingChar: ':',
      jsonViewAsDefault: [],
      binaryAsHex: true,
      maxHashFieldSize: 0,
      readOnly: false,
      defaultSentinelGroup: 'mymaster',
      flushOnImport: false,
    });
  });

  it('returns the configured settings (env vars, command line)', async function () {
    app = await startApp({
      args: ['--read-only', '--folding-char', '/', '--max-hash-field-size', '1024'],
      env: { VIEW_JSON_DEFAULT: 'hash, string', BINARY_AS_HEX: 'false' },
    });
    expect(await (await app.fetch('/api/v3/config')).json()).to.include({
      readOnly: true,
      foldingChar: '/',
      maxHashFieldSize: 1024,
      binaryAsHex: false,
    });
    expect((await (await app.fetch('/api/v3/config')).json()).jsonViewAsDefault).to.deep.equal(['string', 'hash']);
  });

  it('requires a session token with http auth, the auth status tells the header to send it in', async function () {
    app = await startApp({
      args: ['--http-auth-username', 'admin', '--http-auth-password', 'pw'],
      env: { NAUGHTY_ISTIO_WORKAROUND_HEADER: 'X-Rc-Auth' },
    });
    expect((await app.fetch('/api/v3/config')).status).to.equal(401);
    const status = await (await app.fetch('/api/v3/auth/status')).json();
    expect(status.sessionHeader).to.equal('X-Rc-Auth');
    const signIn = await app.fetch('/api/v3/auth/signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'pw' }),
    });
    const { bearerToken } = await signIn.json();
    const res = await app.fetch('/api/v3/config', { headers: { [status.sessionHeader]: `Bearer ${bearerToken}` } });
    expect(res.status).to.equal(200);
  });

  describe('ui.jsonViewAsDefault', function () {
    it('"none", "all" or a comma separated list of types', function () {
      expect(jsonViewTypes('none')).to.deep.equal([]);
      expect(jsonViewTypes('')).to.deep.equal([]);
      expect(jsonViewTypes('all')).to.deep.equal(['string', 'list', 'hash', 'set', 'zset', 'stream']);
      expect(jsonViewTypes(' Hash,zset ,unknown')).to.deep.equal(['hash', 'zset']);
    });
  });
});
