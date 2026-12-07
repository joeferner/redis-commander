import { Box, Button, Group, Loader, Menu, Text, UnstyledButton } from '@mantine/core';
import { useQueryClient, type Query } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { Connection, KeyName, KeyTreeNode } from '../api/api.gen';
import { queryKeys } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { connectionName } from '../connections/connectionName';
import classes from './KeyTree.module.css';
import { ROOT, startsWith } from './keyNames';
import { buildRows, levelId, ROOT_LEVEL, type NodeRow, type TreeRow } from './treeRows';
import { PAGE_SIZE, useKeyTreeLevels, type LevelRequest } from './useKeyTreeLevels';

/** A key the user selected in the tree */
export interface SelectedKey {
  connectionId: string;
  name: KeyName;
  node: KeyTreeNode;
}

const ROW_HEIGHT = 28;
const INDENT = 16;

/** true for a query of a level of the key tree of the connection whose level id is accepted by `levels` */
function isTreeQuery(query: Query, connectionId: string, levels: (id: string) => boolean): boolean {
  const [group, operation, args] = query.queryKey as [unknown, unknown, { query?: Record<string, unknown> }?];
  const q = args?.query;
  if (group !== queryKeys.keys.all[0] || operation !== 'getKeyTree' || q?.['connectionId'] !== connectionId) {
    return false;
  }
  const prefix: KeyName = {
    key: typeof q['prefix'] === 'string' ? q['prefix'] : '',
    keyEncoding: q['prefixEncoding'] === 'base64' ? 'base64' : 'utf8',
  };
  return levels(levelId(prefix));
}

/**
 * The keys of a connection as a tree: the parts of the key names separated by the folding char of the connection are
 * folders. Each level loads when its folder is expanded, in pages, and only the visible rows are rendered, so
 * folders with many keys stay fast. The top level shows the keys of redis.rootPattern (server).
 *
 * Keyboard (ARIA tree): up and down move, right expands or goes to the first child, left collapses or goes to the
 * folder, enter selects a key or toggles a folder, home and end, shift+F10 or the menu key open the context menu.
 */
export function KeyTree(props: {
  connection: Connection;
  selected: KeyName | null;
  onSelect: (key: SelectedKey) => void;
  /** entries per request of a level */
  pageSize?: number;
}) {
  const { connection } = props;
  const queryClient = useQueryClient();
  const domId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  // the prefixes of the expanded folders by level id, and the number of pages to load per level
  const [expanded, setExpanded] = useState<ReadonlyMap<string, KeyName>>(new Map());
  const [pageCounts, setPageCounts] = useState<ReadonlyMap<string, number>>(new Map());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ row: NodeRow; x: number; y: number } | null>(null);

  const levels: LevelRequest[] = [
    { id: ROOT_LEVEL, prefix: ROOT, pages: pageCounts.get(ROOT_LEVEL) ?? 1 },
    ...Array.from(expanded, ([id, prefix]) => ({ id, prefix, pages: pageCounts.get(id) ?? 1 })),
  ];
  const { states, retries } = useKeyTreeLevels(connection.id, levels, props.pageSize ?? PAGE_SIZE);
  const rows = buildRows((id) => states.get(id), new Set(expanded.keys()), connection.foldingChar);
  const rootTotal = states.get(ROOT_LEVEL)?.pages[0]?.total;

  // the React Compiler cannot memoize TanStack Virtual; the app does not use the compiler
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 12,
  });
  const virtualRows = virtualizer.getVirtualItems();

  const loadMore = (id: string) => setPageCounts((counts) => new Map(counts).set(id, (counts.get(id) ?? 1) + 1));

  // the next page loads when its row scrolls into view
  const visibleMore = virtualRows.map((item) => rows[item.index]).find((row) => row?.kind === 'more');
  useEffect(() => {
    if (visibleMore) loadMore(visibleMore.levelId);
  }, [visibleMore?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- once per "more" row

  const toggle = (row: NodeRow) => {
    setExpanded((current) => {
      const next = new Map(current);
      if (current.has(row.id)) {
        // the folders inside close too
        for (const [id, prefix] of current) if (startsWith(prefix, row.name)) next.delete(id);
      } else {
        next.set(row.id, row.name);
      }
      return next;
    });
  };

  const refresh = (accept: (id: string) => boolean) =>
    void queryClient.invalidateQueries({ predicate: (query) => isTreeQuery(query, connection.id, accept) });
  const refreshRow = (row: NodeRow) => {
    if (row.kind === 'key') {
      refresh((id) => id === row.levelId);
    } else {
      // the folder and the expanded folders inside
      const inside = new Set([
        row.id,
        ...[...expanded].filter(([, prefix]) => startsWith(prefix, row.name)).map(([id]) => id),
      ]);
      refresh((id) => inside.has(id));
    }
  };

  const select = (row: NodeRow) => {
    if (row.kind === 'key') props.onSelect({ connectionId: connection.id, name: row.name, node: row.node });
  };

  const activate = (row: TreeRow) => {
    if (row.kind === 'folder') toggle(row);
    else if (row.kind === 'key') select(row);
    else if (row.kind === 'more') loadMore(row.levelId);
    else if (row.kind === 'error') retries.get(row.levelId)?.();
  };

  // the rows the keyboard moves through
  const focusable = rows.filter((row) => row.kind !== 'loading');
  const activeIndex = Math.max(
    0,
    focusable.findIndex((row) => row.id === activeId),
  );
  const active = focusable[activeIndex];
  const moveTo = (row: TreeRow | undefined) => {
    if (!row) return;
    setActiveId(row.id);
    virtualizer.scrollToIndex(rows.indexOf(row), { align: 'auto' });
  };

  const openMenu = (row: NodeRow, x: number, y: number) => {
    setActiveId(row.id);
    setMenu({ row, x, y });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active) return;
    const node = active.kind === 'folder' || active.kind === 'key' ? active : null;
    switch (event.key) {
      case 'ArrowDown':
        moveTo(focusable[activeIndex + 1]);
        break;
      case 'ArrowUp':
        moveTo(focusable[activeIndex - 1]);
        break;
      case 'Home':
        moveTo(focusable[0]);
        break;
      case 'End':
        moveTo(focusable.at(-1));
        break;
      case 'ArrowRight':
        if (node?.kind === 'folder') {
          if (node.expanded) moveTo(focusable[activeIndex + 1]);
          else toggle(node);
        }
        break;
      case 'ArrowLeft':
        if (node?.kind === 'folder' && node.expanded) toggle(node);
        else moveTo(rows.find((row) => row.id === active.levelId));
        break;
      case 'Enter':
      case ' ':
        activate(active);
        break;
      case 'ContextMenu':
      case 'F10':
        if (event.key === 'F10' && !event.shiftKey) return;
        if (node) {
          const element = document.getElementById(`${domId}-${rows.indexOf(node)}`);
          const rect = element?.getBoundingClientRect();
          openMenu(node, (rect?.left ?? 0) + INDENT * node.level, rect?.bottom ?? 0);
        }
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onRowClick = (row: TreeRow) => {
    setActiveId(row.id);
    activate(row);
  };
  const onRowContextMenu = (event: MouseEvent, row: TreeRow) => {
    if (row.kind !== 'folder' && row.kind !== 'key') return;
    event.preventDefault();
    openMenu(row, event.clientX, event.clientY);
  };
  const closeMenu = () => {
    setMenu(null);
    treeRef.current?.focus();
  };

  return (
    <Box className={classes.root}>
      <Group justify="space-between" px="md" py="xs" wrap="nowrap">
        <Text fw={600}>
          Keys{' '}
          {rootTotal !== undefined && (
            <Text span c="dimmed" fw={400}>
              ({rootTotal.toLocaleString()})
            </Text>
          )}
        </Text>
        <Button variant="subtle" size="compact-sm" color="gray" onClick={() => refresh(() => true)}>
          Refresh
        </Button>
      </Group>
      {rootTotal === 0 && (
        <Text c="dimmed" size="sm" px="md">
          No keys.
        </Text>
      )}
      <div ref={scrollRef} className={classes.scroll}>
        <div
          ref={treeRef}
          role="tree"
          aria-label={`Keys of ${connectionName(connection)}`}
          tabIndex={0}
          aria-activedescendant={active ? `${domId}-${rows.indexOf(active)}` : undefined}
          className={classes.tree}
          style={{ height: virtualizer.getTotalSize() }}
          onKeyDown={onKeyDown}
        >
          {virtualRows.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            const isNode = row.kind === 'folder' || row.kind === 'key';
            return (
              <div
                key={item.key}
                id={`${domId}-${item.index}`}
                className={classes.row}
                data-active={row.id === active?.id || undefined}
                data-selected={(isNode && props.selected && sameName(row.name, props.selected)) || undefined}
                style={{
                  transform: `translateY(${item.start}px)`,
                  height: ROW_HEIGHT,
                  paddingLeft: INDENT * row.level,
                }}
                role={isNode ? 'treeitem' : 'none'}
                {...(isNode && {
                  // the name only; the number of keys or the type are the description
                  'aria-label': row.label,
                  'aria-description': row.kind === 'folder' ? `${row.node.count} keys` : (row.node.type ?? ''),
                  'aria-level': row.level,
                  'aria-posinset': row.position,
                  'aria-setsize': row.size,
                  'aria-selected': !!props.selected && sameName(row.name, props.selected),
                  ...(row.kind === 'folder' && { 'aria-expanded': row.expanded }),
                })}
                onClick={() => onRowClick(row)}
                onContextMenu={(event) => onRowContextMenu(event, row)}
              >
                <RowContent row={row} />
              </div>
            );
          })}
        </div>
      </div>

      <Menu
        opened={menu !== null}
        onChange={(opened) => !opened && closeMenu()}
        position="bottom-start"
        withinPortal
        // the anchor is an invisible point at the mouse, not "detached"
        hideDetached={false}
      >
        <Menu.Target>
          <div className={classes.menuAnchor} style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </Menu.Target>
        <Menu.Dropdown>
          {menu && (
            <>
              <Menu.Label>{menu.row.label}</Menu.Label>
              <Menu.Item onClick={() => refreshRow(menu.row)}>Refresh</Menu.Item>
              <Menu.Item
                disabled={menu.row.name.keyEncoding !== 'utf8'}
                onClick={() => void navigator.clipboard?.writeText(menu.row.name.key).catch(() => undefined)}
              >
                {menu.row.kind === 'folder' ? 'Copy prefix' : 'Copy name'}
              </Menu.Item>
              {/* TODO: add, rename, delete (Phase 5 item "Key actions"), export (item "Import/export dialogs") */}
            </>
          )}
        </Menu.Dropdown>
      </Menu>
    </Box>
  );
}

function sameName(a: KeyName, b: KeyName): boolean {
  return a.key === b.key && a.keyEncoding === b.keyEncoding;
}

function RowContent({ row }: { row: TreeRow }) {
  switch (row.kind) {
    case 'folder':
      return (
        <>
          <span className={classes.caret} aria-hidden>
            {row.expanded ? '▾' : '▸'}
          </span>
          <span className={classes.label}>{row.label}</span>
          <Text span size="xs" c="dimmed" ml={6}>
            {row.node.count.toLocaleString()}
          </Text>
        </>
      );
    case 'key':
      return (
        <>
          <span className={classes.caret} />
          <span className={classes.label}>{row.label}</span>
          <Text span size="xs" c="dimmed" ml="auto" pl={6} pr="md">
            {row.node.type}
            {row.node.size !== undefined && ` · ${row.node.size.toLocaleString()}`}
          </Text>
        </>
      );
    case 'loading':
      return (
        <Group gap={6} pl={16}>
          <Loader size={12} />
          <Text size="xs" c="dimmed">
            Loading…
          </Text>
        </Group>
      );
    case 'error':
      return (
        <Group gap={6} pl={16} wrap="nowrap">
          <Text size="xs" c="red" truncate>
            {errorMessage(row.error)}
          </Text>
          <UnstyledButton className={classes.link} tabIndex={-1}>
            Retry
          </UnstyledButton>
        </Group>
      );
    case 'more':
      return (
        <UnstyledButton className={classes.link} pl={16} tabIndex={-1}>
          Load more ({row.loaded?.toLocaleString()} of {row.total?.toLocaleString()})
        </UnstyledButton>
      );
  }
}
