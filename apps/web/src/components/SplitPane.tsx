import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SPLIT_PREFIX, clamp } from '../lib/columnWidths';

interface Props {
  /** localStorage key suffix: the size is remembered per split. */
  storageKey: string;
  /** Width of the first pane in px. */
  defaultSize: number;
  minSize: number;
  /** Space the second pane always keeps, in px. */
  minSecond: number;
  /** When set, the first pane is drawn at collapsedSize and the divider is hidden. */
  collapsed?: boolean;
  collapsedSize?: number;
  className?: string;
  label?: string;
  first: ReactNode;
  second: ReactNode;
}

const readSize = (key: string): number | null => {
  try {
    const v = Number(localStorage.getItem(SPLIT_PREFIX + key));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
};

const writeSize = (key: string, v: number | null) => {
  try {
    if (v === null) localStorage.removeItem(SPLIT_PREFIX + key);
    else localStorage.setItem(SPLIT_PREFIX + key, String(Math.round(v)));
  } catch {
    /* not persisted */
  }
};

/**
 * Two panes side by side with a draggable divider. Drag or use the arrow keys on the divider to
 * resize; double-click it to go back to the default width. The width is saved in localStorage.
 */
export function SplitPane(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(() => readSize(p.storageKey) ?? p.defaultSize);
  const [dragging, setDragging] = useState(false);

  const maxSize = useCallback(
    () => (box.current ? box.current.getBoundingClientRect().width - p.minSecond : Infinity),
    [p.minSecond],
  );
  const apply = useCallback(
    (v: number, persist: boolean) => {
      const next = Math.round(clamp(v, p.minSize, maxSize()));
      setSize(next);
      if (persist) writeSize(p.storageKey, next);
    },
    [p.minSize, p.storageKey, maxSize],
  );

  // Keep the saved size inside the window when it shrinks.
  useEffect(() => {
    const onResize = () => setSize((s) => Math.round(clamp(s, p.minSize, maxSize())));
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [p.minSize, maxSize]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startSize = size;
    setDragging(true);
    let last = size;
    const move = (ev: PointerEvent) => {
      last = startSize + ev.clientX - startX;
      apply(last, false);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setDragging(false);
      apply(last, true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft') apply(size - step, true);
    else if (e.key === 'ArrowRight') apply(size + step, true);
    else if (e.key === 'Home') apply(p.minSize, true);
    else if (e.key === 'End') apply(maxSize(), true);
    else return;
    e.preventDefault();
  };

  const reset = () => {
    writeSize(p.storageKey, null);
    setSize(Math.round(clamp(p.defaultSize, p.minSize, maxSize())));
  };

  const width = p.collapsed ? (p.collapsedSize ?? 36) : size;
  return (
    <div
      ref={box}
      className={`split-pane ${dragging ? 'split-dragging' : ''} ${p.className ?? ''}`}
      style={{ gridTemplateColumns: `${width}px ${p.collapsed ? '0px' : '6px'} minmax(0, 1fr)` }}
    >
      {p.first}
      {p.collapsed ? (
        <span />
      ) : (
        <div
          className="split-divider"
          role="separator"
          aria-orientation="vertical"
          aria-label={p.label ?? 'Resize panels'}
          aria-valuenow={size}
          aria-valuemin={p.minSize}
          tabIndex={0}
          title="Drag to resize. Double-click to reset."
          onPointerDown={onPointerDown}
          onDoubleClick={reset}
          onKeyDown={onKeyDown}
        />
      )}
      {p.second}
    </div>
  );
}
