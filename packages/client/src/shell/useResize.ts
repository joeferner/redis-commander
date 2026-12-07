import { useState, type HTMLAttributes, type KeyboardEvent, type PointerEvent } from 'react';

export interface ResizeOptions {
  /** Size at the start, in pixels */
  initial: number;
  min: number;
  /** Largest size, read at each change (depends on the size of the window) */
  max: () => number;
  /** x: the handle moves left and right (a width), y: up and down (a height) */
  axis: 'x' | 'y';
  /** 1 if moving the handle right or down makes the panel larger, -1 if left or up */
  direction: 1 | -1;
  /** Name of the separator for screen readers */
  label: string;
}

const KEY_STEP = 10;
const KEY_STEP_LARGE = 50;

/**
 * The size of a panel the user resizes with a handle: by dragging it with the mouse, pen or finger, or with the arrow
 * keys when it has the focus (shift for larger steps). Returns the size and the props of the handle element.
 */
export function useResize(options: ResizeOptions): [number, HTMLAttributes<HTMLElement>] {
  const { initial, min, max, axis, direction, label } = options;
  const [size, setSize] = useState(initial);
  const clamp = (value: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max())));
  const position = (event: { clientX: number; clientY: number }) => (axis === 'x' ? event.clientX : event.clientY);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const start = position(event);
    const startSize = size;
    handle.setPointerCapture(event.pointerId);
    const move = (moved: globalThis.PointerEvent) => setSize(clamp(startSize + direction * (position(moved) - start)));
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const keys = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    // the first key moves the handle left or up
    const moves = event.key === keys[0] ? -step : event.key === keys[1] ? step : 0;
    if (moves === 0) return;
    event.preventDefault();
    setSize(clamp(size + direction * moves));
  };

  return [
    size,
    {
      role: 'separator',
      'aria-label': label,
      // a separator between panels side by side is vertical
      'aria-orientation': axis === 'x' ? 'vertical' : 'horizontal',
      'aria-valuenow': size,
      'aria-valuemin': min,
      tabIndex: 0,
      onPointerDown,
      onKeyDown,
    },
  ];
}
