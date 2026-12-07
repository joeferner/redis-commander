import { Box } from '@mantine/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef } from 'react';
import classes from './HexView.module.css';

const BYTES_PER_ROW = 16;
const ROW_HEIGHT = 20;

/** One row of the hex dump: offset, the bytes in hex and as ASCII (others as ".") */
export function hexRow(bytes: Uint8Array, offset: number): { offset: string; hex: string; ascii: string } {
  const row = bytes.subarray(offset, offset + BYTES_PER_ROW);
  const hex = Array.from(row, (byte) => byte.toString(16).padStart(2, '0'));
  return {
    offset: offset.toString(16).padStart(8, '0'),
    // a gap after 8 bytes
    hex: [...hex.slice(0, 8), '', ...hex.slice(8)].join(' ').trimEnd(),
    ascii: Array.from(row, (byte) => (byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.')).join(''),
  };
}

/** The bytes of a value as hex dump; only the visible rows are rendered */
export function HexView(props: { bytes: Uint8Array; label: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = Math.ceil(props.bytes.length / BYTES_PER_ROW);
  // the React Compiler cannot memoize TanStack Virtual; the app does not use the compiler
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });

  return (
    <Box ref={scrollRef} className={classes.scroll} role="region" aria-label={props.label} tabIndex={0}>
      <div className={classes.rows} style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = hexRow(props.bytes, item.index * BYTES_PER_ROW);
          return (
            <div key={item.key} className={classes.row} style={{ transform: `translateY(${item.start}px)` }}>
              <span className={classes.offset}>{row.offset}</span>
              <span className={classes.hex}>{row.hex}</span>
              <span className={classes.ascii}>{row.ascii}</span>
            </div>
          );
        })}
      </div>
    </Box>
  );
}
