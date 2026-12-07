// The web client at the url prefix: index.html with the prefix, relative assets, the redirects to the trailing slash
// and from the preview path /ui/. Runs the express app in this process with a client build of a temporary directory.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { injectUrlPrefix, mountUi } from '../build/lib/ui.js';

const INDEX = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script type="module" crossorigin src="./assets/index-abc.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

/** a client build: index.html and one asset */
function createBuild() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redis-commander-ui-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), INDEX);
  fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), 'console.log(1);');
  fs.writeFileSync(path.join(dir, 'favicon.svg'), '<svg/>');
  return dir;
}

/** starts an app with the client mounted, returns its base url and a stop function */
async function serve(urlPrefix, uiDir) {
  const app = express();
  mountUi(app, urlPrefix, uiDir);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    fetch: (url) => fetch(base + url, { redirect: 'manual' }),
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('ui', function () {
  let uiDir;
  const apps = [];

  beforeAll(() => {
    uiDir = createBuild();
  });

  afterAll(async () => {
    for (const app of apps) await app.stop();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('puts the url prefix into the head of index.html, escaped', function () {
    expect(injectUrlPrefix('<html><head><title>x</title></head></html>', '/rc')).to.include(
      '<head>\n    <meta name="redis-commander-url-prefix" content="/rc" />',
    );
    expect(injectUrlPrefix('<head>', '/a"b<c')).to.include('content="/a&#34;b&#60;c"');
  });

  for (const urlPrefix of ['', '/rc']) {
    describe(`url prefix "${urlPrefix}"`, function () {
      let app;
      beforeAll(async () => {
        app = await serve(urlPrefix, uiDir);
        apps.push(app);
      });

      it('serves index.html with the prefix at {prefix}/, revalidated', async function () {
        for (const url of [`${urlPrefix}/`, `${urlPrefix}/index.html`]) {
          const res = await app.fetch(url);
          expect(res.status).to.equal(200);
          expect(res.headers.get('content-type')).to.match(/^text\/html/);
          expect(res.headers.get('cache-control')).to.equal('no-cache');
          const html = await res.text();
          expect(html).to.include(`<meta name="redis-commander-url-prefix" content="${urlPrefix}" />`);
          expect(html).to.include('src="./assets/index-abc.js"');
        }
      });

      it('redirects the preview at {prefix}/ui/ to the client, keeping the query', async function () {
        for (const url of [`${urlPrefix}/ui`, `${urlPrefix}/ui/`]) {
          const res = await app.fetch(`${url}?x=1`);
          expect(res.status, url).to.equal(301);
          expect(res.headers.get('location'), url).to.equal(`${urlPrefix}/?x=1`);
        }
      });

      it('serves the assets, those with a hash in their name cached for long', async function () {
        let res = await app.fetch(`${urlPrefix}/assets/index-abc.js`);
        expect(res.status).to.equal(200);
        expect(res.headers.get('cache-control')).to.include('immutable');
        res = await app.fetch(`${urlPrefix}/favicon.svg`);
        expect(res.status).to.equal(200);
        expect((await app.fetch(`${urlPrefix}/assets/nope.js`)).status).to.equal(404);
      });
    });
  }

  it('redirects {prefix} to {prefix}/ (relative assets), keeping the query', async function () {
    const app = await serve('/rc', uiDir);
    apps.push(app);
    const res = await app.fetch('/rc?x=1');
    expect(res.status).to.equal(301);
    expect(res.headers.get('location')).to.equal('/rc/?x=1');
  });

  it('answers 404 with a hint when the client is not built', async function () {
    const app = await serve('/rc', null);
    apps.push(app);
    const res = await app.fetch('/rc/');
    expect(res.status).to.equal(404);
    expect(await res.text()).to.include('npm run build');
  });
});
