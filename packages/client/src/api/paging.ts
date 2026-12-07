import type { KeyTreePage, ListValue, ZSetValue } from './api.gen';

/**
 * `getNextPageParam` for the reads paged by offset (`@Paginate` without `next`): the next page starts after the
 * entries of all pages loaded so far, until `total` is reached. The first page starts at 0 (the server default). An
 * empty page ends the paging too, so a level that shrinks while it is read cannot page forever.
 */
export function offsetPaging<TPage>(items: (page: TPage) => readonly unknown[], total: (page: TPage) => number) {
  return {
    getNextPageParam: (lastPage: TPage, allPages: TPage[]): number | undefined => {
      const loaded = allPages.reduce((sum, page) => sum + items(page).length, 0);
      return items(lastPage).length > 0 && loaded < total(lastPage) ? loaded : undefined;
    },
  };
}

/** Paging of `values.getList` (useValuesGetListInfinite) */
export const listPaging = offsetPaging<ListValue>(
  (page) => page.items,
  (page) => page.length,
);

/** Paging of `values.getZSet` (useValuesGetZSetInfinite) */
export const zsetPaging = offsetPaging<ZSetValue>(
  (page) => page.members,
  (page) => page.length,
);

/** Paging of `keys.getKeyTree` (useKeysGetKeyTreeInfinite) */
export const keyTreePaging = offsetPaging<KeyTreePage>(
  (page) => page.nodes,
  (page) => page.total,
);
