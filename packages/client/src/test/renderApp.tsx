// Renders the app in jsdom with a fake server: the tests of the components. A test file that uses it starts with
// the comment `// @vitest-environment jsdom`.
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach } from 'vitest';
import { App } from '../App';
import { CovenixClientProvider } from '../api/api.hooks.gen';
import { createApiClient } from '../api/client';
import { createQueryClient } from '../api/queryClient';
import { SessionStore } from '../api/session';
import { theme } from '../theme';

// browser APIs Mantine uses that jsdom does not have
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
});
// the autosize textarea resizes when fonts are loaded
if (!('fonts' in document)) {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { addEventListener: () => undefined, removeEventListener: () => undefined },
  });
}
// the options of a Select scroll into view when the keyboard moves; jsdom has no scrolling
if (!('scrollIntoView' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
}
// jsdom has no layout: elements are 600 pixels high for the virtual lists (TanStack Virtual reads clientHeight)
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
// jsdom has no ResizeObserver (its type says there is one)
if (!('ResizeObserver' in globalThis))
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

afterEach(cleanup);

export interface FakeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
}

/** Answers a request: a status and a JSON body, or undefined for a 404 */
export type FakeServer = (request: FakeRequest) => { status: number; body?: unknown } | undefined;

export function json(body: unknown, status = 200) {
  return { status, body };
}

export function problem(status: number, title: string) {
  return { status, body: { type: 'about:blank', title, status } };
}

/** Renders the App against the fake server; returns the requests it made and its session store */
export function renderApp(server: FakeServer, store = new SessionStore(undefined), ssoToken?: string) {
  return renderWithServer(<App store={store} ssoToken={ssoToken} />, server, store);
}

/** Renders a part of the app with the providers of the app against the fake server */
export function renderWithServer(ui: ReactNode, server: FakeServer, store = new SessionStore(undefined)) {
  const requests: FakeRequest[] = [];
  // the generated client calls fetch with the url as a string
  const fakeFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input as string, 'http://localhost');
    const request: FakeRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init?.headers),
      // JSON parsed; a form (multipart) as it is
      body:
        typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body instanceof FormData ? init.body : undefined,
    };
    requests.push(request);
    const answer = server(request) ?? problem(404, 'Not Found');
    if (answer.status === 0) return Promise.reject(new TypeError('Failed to fetch'));
    const contentType = answer.status >= 400 ? 'application/problem+json' : 'application/json';
    return Promise.resolve(
      new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
        status: answer.status,
        headers: { 'content-type': contentType },
      }),
    );
  };
  const queryClient = createQueryClient({ onUnauthorized: () => store.clear() });
  // no retries with backoff: a failed request shows its error at once
  queryClient.setDefaultOptions({ queries: { retry: false } });

  const result = render(
    // env "test": no transitions (a Select's options would stay hidden in jsdom) and no portals
    <MantineProvider theme={theme} env="test">
      <QueryClientProvider client={queryClient}>
        <CovenixClientProvider client={createApiClient(store, fakeFetch)}>{ui}</CovenixClientProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
  return { ...result, requests, store };
}
