import { describe, expect, it } from 'vitest';
import type { KeyTreeNode, KeyTreePage } from '../api/api.gen';
import { buildRows, levelId, ROOT_LEVEL, type LevelState } from './treeRows';

const folder = (name: string, count: number): KeyTreeNode => ({ name, nameEncoding: 'utf8', folder: true, count });
const key = (name: string, type = 'string'): KeyTreeNode => ({
  name,
  nameEncoding: 'utf8',
  folder: false,
  count: 0,
  type,
});
const page = (nodes: KeyTreeNode[], total = nodes.length): KeyTreePage => ({ nodes, total });
const levels = (map: Record<string, LevelState>) => (id: string) => map[id];
const summary = (rows: ReturnType<typeof buildRows>) =>
  rows.map((row) => `${'  '.repeat(row.level - 1)}${row.kind}${'label' in row ? ` ${row.label}` : ''}`);

const userLevel = levelId({ key: 'user:', keyEncoding: 'utf8' });

describe('buildRows', () => {
  it('shows the top level while it loads', () => {
    expect(summary(buildRows(levels({}), new Set(), ':'))).toEqual(['loading']);
  });

  it('shows the levels of the expanded folders below them', () => {
    const rows = buildRows(
      levels({
        [ROOT_LEVEL]: {
          pages: [page([folder('session:', 3), folder('user:', 2), key('config', 'hash')])],
          error: null,
        },
        [userLevel]: { pages: [page([key('1'), key('2')])], error: null },
      }),
      new Set([userLevel]),
      ':',
    );
    expect(summary(rows)).toEqual(['folder session', 'folder user', '  key 1', '  key 2', 'key config']);
    expect(rows[1]).toMatchObject({ id: userLevel, expanded: true, position: 2, size: 3 });
    expect(rows[2]).toMatchObject({
      name: { key: 'user:1', keyEncoding: 'utf8' },
      levelId: userLevel,
      position: 1,
      size: 2,
    });
  });

  it('offers more entries until the level is loaded and shows loading pages and errors', () => {
    const first = page([key('a'), key('b')], 5);
    expect(summary(buildRows(levels({ [ROOT_LEVEL]: { pages: [first], error: null } }), new Set(), ':')).at(-1)).toBe(
      'more',
    );
    expect(buildRows(levels({ [ROOT_LEVEL]: { pages: [first], error: null } }), new Set(), ':').at(-1)).toMatchObject({
      loaded: 2,
      total: 5,
    });
    expect(
      summary(buildRows(levels({ [ROOT_LEVEL]: { pages: [first, undefined], error: null } }), new Set(), ':')).at(-1),
    ).toBe('loading');
    expect(
      summary(
        buildRows(levels({ [ROOT_LEVEL]: { pages: [first, undefined], error: new Error('x') } }), new Set(), ':'),
      ),
    ).toEqual(['key a', 'key b', 'error']);
    // a level that shrank while it was read: no endless "more"
    expect(
      summary(buildRows(levels({ [ROOT_LEVEL]: { pages: [first, page([], 5)], error: null } }), new Set(), ':')),
    ).toEqual(['key a', 'key b']);
  });

  it('labels folders without the folding char and binary names with escapes', () => {
    const binary: KeyTreeNode = { name: btoa('\xff:'), nameEncoding: 'base64', folder: true, count: 1 };
    const rows = buildRows(
      levels({ [ROOT_LEVEL]: { pages: [page([folder('a::', 1), binary, key('b:')])], error: null } }),
      new Set(),
      '::',
    );
    expect(rows.map((row) => ('label' in row ? row.label : ''))).toEqual(['a', '\\xff:', 'b:']);
  });
});
