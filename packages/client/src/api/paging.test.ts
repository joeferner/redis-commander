import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { createClient, type ListValue } from './api.gen';
import { keysGetKeyTreeInfiniteQueryOptions, valuesGetListInfiniteQueryOptions } from './api.hooks.gen';
import { keyTreePaging, listPaging } from './paging';

/** A client whose fetch answers the list and key tree reads from memory, recording the requested urls */
function fakeClient(listLength: number, treeTotal: number) {
  const urls: URL[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    const query = url.searchParams;
    let body: unknown;
    if (url.pathname === '/api/v3/lists') {
      const start = Number(query.get('start') ?? 0);
      const count = Number(query.get('count') ?? 100);
      const items = Array.from({ length: Math.max(0, Math.min(count, listLength - start)) }, (_, i) => ({
        value: `e${start + i}`,
        valueEncoding: 'utf8' as const,
      }));
      body = { type: 'list', start, items, length: listLength } satisfies ListValue;
    } else if (url.pathname === '/api/v3/keys/tree') {
      const offset = Number(query.get('offset') ?? 0);
      const limit = Number(query.get('limit') ?? 1000);
      const nodes = Array.from({ length: Math.max(0, Math.min(limit, treeTotal - offset)) }, (_, i) => ({
        name: `k${offset + i}`,
        nameEncoding: 'utf8',
        folder: false,
        count: 0,
      }));
      body = { nodes, total: treeTotal };
    } else {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    return Promise.resolve(Response.json(body));
  };
  return { client: createClient({ baseUrl: 'http://redis-commander.test', fetch }), urls };
}

/** Fetches all pages of an infinite query */
async function fetchAll<T>(options: unknown): Promise<T[]> {
  const observer = new InfiniteQueryObserver(new QueryClient(), options as never);
  await observer.refetch();
  while (observer.getCurrentResult().hasNextPage) {
    await observer.fetchNextPage();
  }
  const result = observer.getCurrentResult();
  if (result.error) {
    throw result.error;
  }
  return (result.data as { pages: T[] }).pages;
}

describe('offset paging', () => {
  it('pages a list by start until its length', async () => {
    const { client, urls } = fakeClient(250, 0);
    const options = valuesGetListInfiniteQueryOptions(
      client,
      { query: { connectionId: 'c', key: 'l', count: 100 } },
      listPaging,
    );
    const pages = await fetchAll<ListValue>(options);
    expect(pages.map((page) => page.items.length)).toEqual([100, 100, 50]);
    expect(urls.map((url) => url.searchParams.get('start'))).toEqual(['0', '100', '200']);
  });

  it('pages the key tree by offset until its total', async () => {
    const { client, urls } = fakeClient(0, 25);
    const options = keysGetKeyTreeInfiniteQueryOptions(
      client,
      { query: { connectionId: 'c', limit: 10 } },
      keyTreePaging,
    );
    const pages = await fetchAll<{ nodes: unknown[] }>(options);
    expect(pages.flatMap((page) => page.nodes)).toHaveLength(25);
    // the validating client sends the defaults of the query: offset 0 on the first page
    expect(urls.map((url) => url.searchParams.get('offset'))).toEqual(['0', '10', '20']);
  });

  it('stops at an empty page even if the total says otherwise', () => {
    const empty: ListValue = { type: 'list', start: 100, items: [], length: 500 };
    const first: ListValue = { type: 'list', start: 0, items: [{ value: 'a', valueEncoding: 'utf8' }], length: 500 };
    expect(listPaging.getNextPageParam(first, [first])).toBe(1);
    expect(listPaging.getNextPageParam(empty, [first, empty])).toBeUndefined();
  });

  it('stops at the end of an empty level', () => {
    expect(keyTreePaging.getNextPageParam({ nodes: [], total: 0 }, [{ nodes: [], total: 0 }])).toBeUndefined();
  });
});
