// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { exportUrl } from '../keys/actions/ImportExportDialogs';
import { createApiClient } from './client';
import { SessionStore } from './session';
import { urlPrefix } from './urlPrefix';

function page(prefix?: string): Document {
  const doc = document.implementation.createHTMLDocument();
  if (prefix !== undefined) {
    const meta = doc.createElement('meta');
    meta.name = 'redis-commander-url-prefix';
    meta.content = prefix;
    doc.head.append(meta);
  }
  return doc;
}

describe('url prefix', () => {
  it('is read from the meta tag of the server, empty without one (Vite dev server)', () => {
    expect(urlPrefix(page('/rc'))).toBe('/rc');
    expect(urlPrefix(page('/rc/'))).toBe('/rc');
    expect(urlPrefix(page(''))).toBe('');
    expect(urlPrefix(page())).toBe('');
  });

  it('prefixes the API requests and the export url', async () => {
    const urls: string[] = [];
    const client = createApiClient(
      new SessionStore(undefined),
      (input: RequestInfo | URL) => {
        urls.push(input instanceof Request ? input.url : String(input));
        return Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }));
      },
      '/rc',
    );
    await client.auth.getAuthStatus().catch(() => undefined);
    expect(urls[0]).toMatch(/^\/rc\/api\/v3\/auth/);
    expect(exportUrl('c1', 'redis', 'a:', 'token', '/rc')).toBe(
      '/rc/api/v3/export?connectionId=c1&type=redis&keyPrefix=a%3A&token=token',
    );
    expect(exportUrl('c1', 'json', '', undefined, '')).toBe('/api/v3/export?connectionId=c1&type=json&keyPrefix=');
  });
});
