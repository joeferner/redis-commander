import { Box, Button, Group, Loader, Text, UnstyledButton } from '@mantine/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, type ReactNode } from 'react';
import classes from './ElementList.module.css';

export interface Column<T> {
  header: string;
  /** CSS grid track, e.g. "80px" or "1fr" */
  width: string;
  render: (item: T) => ReactNode;
}

const ROW_HEIGHT = 30;

/**
 * The elements of a list, set or sorted set as a table: only the visible rows are rendered, and the next page loads
 * when the end of the loaded rows scrolls into view. A click on a row (or enter on its button) opens it.
 */
export function ElementList<T>(props: {
  label: string;
  items: T[];
  total: number;
  columns: Column<T>[];
  itemKey: (item: T) => string;
  /** the name of the row for screen readers */
  itemLabel: (item: T) => string;
  onOpen: (item: T) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const { items, columns } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const template = columns.map((column) => column.width).join(' ');
  // the React Compiler cannot memoize TanStack Virtual; the app does not use the compiler
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => {
      const item = items[index];
      return item === undefined ? index : props.itemKey(item);
    },
    overscan: 15,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const lastVisible = virtualRows.at(-1)?.index ?? -1;
  // the end of the loaded rows is in view (also after a page that added no rows: a step of SSCAN may be empty)
  const atEnd = lastVisible >= items.length - 5;
  const { hasMore, loadingMore, onLoadMore } = props;
  useEffect(() => {
    if (atEnd && hasMore && !loadingMore) onLoadMore();
  }, [atEnd, hasMore, loadingMore, onLoadMore, items.length]);

  return (
    <Box>
      <div role="table" aria-label={props.label} aria-rowcount={props.total + 1} className={classes.table}>
        <div role="row" className={classes.header} style={{ gridTemplateColumns: template }}>
          {columns.map((column) => (
            <div role="columnheader" key={column.header}>
              {column.header}
            </div>
          ))}
        </div>
        <div ref={scrollRef} className={classes.scroll}>
          <div role="rowgroup" className={classes.rows} style={{ height: virtualizer.getTotalSize() }}>
            {virtualRows.map((row) => {
              const item = items[row.index];
              if (item === undefined) return null;
              return (
                <UnstyledButton
                  key={row.key}
                  role="row"
                  aria-rowindex={row.index + 2}
                  aria-label={props.itemLabel(item)}
                  className={classes.row}
                  style={{ gridTemplateColumns: template, transform: `translateY(${row.start}px)` }}
                  onClick={() => props.onOpen(item)}
                >
                  {columns.map((column) => (
                    <div role="cell" key={column.header} className={classes.cell}>
                      {column.render(item)}
                    </div>
                  ))}
                </UnstyledButton>
              );
            })}
          </div>
        </div>
      </div>
      <Group justify="space-between" mt={4}>
        <Text size="xs" c="dimmed">
          {items.length === props.total
            ? `${props.total.toLocaleString()} ${props.total === 1 ? 'element' : 'elements'}`
            : `${items.length.toLocaleString()} of ${props.total.toLocaleString()} loaded`}
        </Text>
        {props.loadingMore && <Loader size={14} aria-label="Loading more" />}
        {props.hasMore && !props.loadingMore && (
          <Button size="compact-xs" variant="subtle" onClick={props.onLoadMore}>
            Load more
          </Button>
        )}
      </Group>
    </Box>
  );
}
