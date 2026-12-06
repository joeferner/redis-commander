// Integration tests: mounting of the API v3 (covenix), its OpenAPI document and error responses

import fs from 'fs';
import path from 'path';
import express from 'express';
import { z } from 'zod';
import { Body, BodyParam, Get, Post, Returns, Route } from 'covenix';
import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest';
import { createApi, mountApi } from '../build/lib/api/index.js';
// the shared schemas as the server uses them: bundled into build/shared, zod imported from node_modules
import { KeyRef, ProblemDetails, RedisValue } from '../build/shared/index.js';
import { startApp } from './helpers/app.js';
import { closeTestRedis } from './helpers/redis.js';

const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));

/** expects a RFC 9457 Problem Details response */
async function expectProblem(res, status) {
  expect(res.status).to.equal(status);
  expect(res.headers.get('content-type')).to.match(/^application\/problem\+json/);
  const body = await res.json();
  expect(body).to.include({ type: 'about:blank', status });
  return body;
}

describe('API v3', function () {
  let app;

  beforeAll(async function () {
    app = await startApp();
  });

  afterAll(async function () {
    if (app) await app.stop();
    await closeTestRedis();
  });

  describe('OpenAPI document', function () {
    it('is served at /api/v3/openapi.json', async function () {
      const res = await app.fetch('/api/v3/openapi.json');
      expect(res.status).to.equal(200);
      const doc = await res.json();
      expect(doc.openapi).to.equal('3.1.0');
      expect(doc.info).to.include({ title: 'Redis Commander API', version });
      expect(doc.servers).to.equal(undefined);
      expect(doc.paths).to.be.an('object');
    });

    it('has the security headers of all responses', async function () {
      const res = await app.fetch('/api/v3/openapi.json');
      expect(res.headers.get('content-security-policy')).to.include("default-src 'self'");
      expect(res.headers.get('x-content-type-options')).to.equal('nosniff');
      expect(res.headers.get('x-powered-by')).to.equal(null);
    });
  });

  describe('docs UI', function () {
    it('is served at /api/docs and renders the OpenAPI document with Scalar', async function () {
      const res = await app.fetch('/api/docs');
      expect(res.status).to.equal(200);
      expect(res.headers.get('content-type')).to.match(/^text\/html/);
      const html = await res.text();
      expect(html).to.include('<title>Redis Commander API</title>');
      expect(html).to.include('data-url="/api/v3/openapi.json"');
      expect(html).to.include('<script src="/api/docs/scalar.js"></script>');
      // no requests to the services of Scalar
      const config = JSON.parse(/data-configuration="([^"]*)"/.exec(html)[1].replace(/&quot;/g, '"'));
      expect(config).to.include({ telemetry: false, withDefaultFonts: false, showDeveloperTools: 'never' });
      expect(config.agent).to.deep.equal({ disabled: true });
      expect(config.mcp).to.deep.equal({ disabled: true });
    });

    it('serves the vendored Scalar bundle with its license notices', async function () {
      const res = await app.fetch('/api/docs/scalar.js');
      expect(res.status).to.equal(200);
      expect(res.headers.get('content-type')).to.match(/javascript/);
      const js = await res.text();
      expect(js.startsWith('/*! @scalar/api-reference ')).to.equal(true);
      expect(js).to.include('MIT License');
      expect(js.length).to.be.greaterThan(1000000);
    });
  });

  describe('errors are Problem Details', function () {
    it('unknown routes and methods', async function () {
      let body = await expectProblem(await app.fetch('/api/v3/does/not/exist'), 404);
      expect(body).to.include({ title: 'Not Found', detail: 'no route GET /api/v3/does/not/exist' });
      body = await expectProblem(await app.fetch('/api/v3/openapi.json', { method: 'DELETE' }), 404);
      expect(body.detail).to.equal('no route DELETE /api/v3/openapi.json');
    });

    it('invalid JSON body', async function () {
      const res = await app.fetch('/api/v3/anything', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"no json',
      });
      const body = await expectProblem(res, 400);
      expect(body.title).to.equal('Bad Request');
    });

    it('body too large', async function () {
      const res = await app.fetch('/api/v3/anything', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value: 'x'.repeat(200 * 1024) }),
      });
      await expectProblem(res, 413);
    });

    it('cross-origin requests changing data are still rejected before the API', async function () {
      const res = await app.fetch('/api/v3/anything', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } });
      expect(res.status).to.equal(403);
    });
  });

  it('the legacy routes are unchanged', async function () {
    const res = await app.fetch('/apiv2/server/info');
    expect(res.status).to.equal(200);
    expect((await res.json()).data).to.be.an('array');
  });

  describe('with url prefix', function () {
    let prefixed;

    beforeAll(async function () {
      prefixed = await startApp({ urlPrefix: '/rc' });
    });

    afterAll(async function () {
      if (prefixed) await prefixed.stop();
    });

    it('serves the API below the prefix, the prefix is the server url of the document', async function () {
      const res = await prefixed.fetch('/rc/api/v3/openapi.json');
      expect(res.status).to.equal(200);
      const doc = await res.json();
      expect(doc.servers).to.deep.equal([{ url: '/rc' }]);
      // the paths do not depend on the prefix: the generated client is the same for all installations
      for (const p of Object.keys(doc.paths)) expect(p.startsWith('/api/v3/')).to.equal(true);
    });

    it('answers unknown API routes below the prefix with Problem Details', async function () {
      const body = await expectProblem(await prefixed.fetch('/rc/api/v3/nope'), 404);
      expect(body.detail).to.equal('no route GET /rc/api/v3/nope');
    });

    it('serves the docs UI below the prefix, with the prefixed urls', async function () {
      const html = await (await prefixed.fetch('/rc/api/docs')).text();
      expect(html).to.include('data-url="/rc/api/v3/openapi.json"');
      expect(html).to.include('<script src="/rc/api/docs/scalar.js"></script>');
      expect((await prefixed.fetch('/rc/api/docs/scalar.js')).status).to.equal(200);
    });

    it('does not serve the API without the prefix', async function () {
      const res = await prefixed.fetch('/api/v3/openapi.json');
      expect(res.status).to.not.equal(200);
    });
  });

  describe('with http auth', function () {
    let secured;

    beforeAll(async function () {
      secured = await startApp({ args: ['--http-auth-username', 'admin', '--http-auth-password', 'secret'] });
    });

    afterAll(async function () {
      if (secured) await secured.stop();
    });

    it('the OpenAPI document is public (it describes the open source API, no data)', async function () {
      expect((await secured.fetch('/api/v3/openapi.json')).status).to.equal(200);
    });

    it('the docs UI is public too', async function () {
      expect((await secured.fetch('/api/docs')).status).to.equal(200);
      expect((await secured.fetch('/api/docs/scalar.js')).status).to.equal(200);
    });

    it('the legacy routes still need a session', async function () {
      expect((await secured.fetch('/apiv2/server/info')).status).to.equal(401);
    });
  });

  describe('response validation (in process, with a test controller)', function () {
    class BrokenController {
      get() {
        return { id: 1, passwordHash: 'secret-hash' };
      }
    }
    // decorators applied as functions, the tests are JavaScript
    Get('broken')(BrokenController.prototype, 'get');
    Returns(200, z.object({ id: z.number() }).strict())(BrokenController.prototype, 'get');
    Route('test')(BrokenController);

    it('a response not matching its schema is a plain 500, the details are logged and not sent', async function () {
      const api = createApi('1.0.0', '');
      api.group('/api/v3', (v3) => v3.register(new BrokenController()));
      const testApp = express();
      mountApi(testApp, api, '');
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      const server = testApp.listen(0);
      try {
        await new Promise((resolve) => server.once('listening', resolve));
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v3/test/broken`);
        const body = await expectProblem(res, 500);
        expect(body).to.deep.equal({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
        expect(errorLog).toHaveBeenCalledOnce();
        expect(String(errorLog.mock.calls[0][0])).to.equal('error in GET /api/v3/test/broken:');
      } finally {
        errorLog.mockRestore();
        server.close();
      }
    });
  });

  describe('shared schemas with covenix (in process, with a test controller)', function () {
    class ValueController {
      read(body) {
        return { type: 'string', value: `value of ${body.key}`, valueEncoding: 'utf8' };
      }
    }
    Post('read')(ValueController.prototype, 'read');
    Body(KeyRef)(ValueController.prototype, 'read');
    BodyParam()(ValueController.prototype, 'read', 0);
    Returns(200, RedisValue)(ValueController.prototype, 'read');
    Returns(422, ProblemDetails)(ValueController.prototype, 'read');
    Route('value')(ValueController);

    let server;
    let baseUrl;

    beforeAll(async function () {
      const api = createApi('1.0.0', '');
      api.group('/api/v3', (v3) => v3.register(new ValueController()));
      const testApp = express();
      testApp.use(express.json());
      mountApi(testApp, api, '');
      server = testApp.listen(0);
      await new Promise((resolve) => server.once('listening', resolve));
      baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    afterAll(function () {
      server?.close();
    });

    const post = (body) =>
      fetch(`${baseUrl}/api/v3/value/read`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    it('the named schemas are components of the OpenAPI document', async function () {
      const doc = await (await fetch(`${baseUrl}/api/v3/openapi.json`)).json();
      expect(Object.keys(doc.components.schemas)).to.include.members([
        'KeyRef',
        'ConnectionId',
        'Encoding',
        'RedisValue',
        'StringValue',
        'ZSetScore',
        'ProblemDetails',
      ]);
      const operation = doc.paths['/api/v3/value/read'].post;
      expect(operation.requestBody.content['application/json'].schema).to.deep.equal({
        $ref: '#/components/schemas/KeyRef',
      });
      expect(operation.responses['200'].content['application/json'].schema).to.deep.equal({
        $ref: '#/components/schemas/RedisValue',
      });
    });

    it('build/shared imports zod from node_modules instead of bundling a second copy', function () {
      const bundle = fs.readFileSync(path.join(import.meta.dirname, '..', 'build', 'shared', 'index.js'), 'utf8');
      expect(bundle).to.match(/from "zod"/);
      expect(bundle).to.not.include('globalRegistry');
    });

    it('validates requests with the shared schemas, defaults applied', async function () {
      const res = await post({ connectionId: 'R:localhost:6379:0', key: 'a/b' });
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({ type: 'string', value: 'value of a/b', valueEncoding: 'utf8' });
    });

    it('invalid requests are 422 Problem Details with the invalid fields', async function () {
      const body = await expectProblem(await post({ connectionId: 'c', key: '%%%', keyEncoding: 'base64' }), 422);
      expect(body.errors).to.deep.equal([{ path: ['key'], message: 'key is not valid base64' }]);
      expect(ProblemDetails.safeParse(body).success).to.equal(true);
    });
  });
});
