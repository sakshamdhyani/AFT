import { useEffect } from 'react';
import {
  MIN_COL_WIDTH,
  columnKeys,
  readWidths,
  tableStorageKey,
  writeWidths,
  type WidthMap,
} from './columnWidths';

/**
 * Makes the columns of every plain `<table>` in the app resizable, without each page opting in.
 *
 * A MutationObserver finds tables as pages render them and appends a drag handle to each header
 * cell. Dragging switches that table to a fixed layout and saves the widths in localStorage, keyed
 * by page and header labels, so the layout comes back next visit. Double-clicking a handle resets
 * the table to its automatic widths.
 *
 * Skipped: the entity DataGrid (it has its own resizing saved with the view), tables with grouped
 * headers (colspan/rowspan) and anything inside `[data-no-resize]`.
 */
export function useResizableTables(): void {
  useEffect(() => {
    let frame = 0;
    const scan = () => {
      frame = 0;
      document.querySelectorAll('table').forEach(enhance);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(scan);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    schedule();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
}

const storage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

function headerCells(table: HTMLTableElement): HTMLTableCellElement[] | null {
  const head = table.tHead;
  if (!head || head.rows.length === 0) return null;
  for (const row of Array.from(head.rows))
    for (const c of Array.from(row.cells)) if (c.colSpan > 1 || c.rowSpan > 1) return null;
  const cells = Array.from(head.rows[head.rows.length - 1]!.cells);
  return cells.length > 1 ? cells : null;
}

/** Header label of a cell, ignoring our own handle. */
const labelOf = (cell: HTMLElement) => cell.textContent ?? '';

function enhance(table: HTMLTableElement): void {
  if (table.classList.contains('data-grid') || table.closest('[data-no-resize]')) return;
  const cells = headerCells(table);
  if (!cells) return;
  const keys = columnKeys(cells.map(labelOf));
  const key = tableStorageKey(window.location.pathname, keys, table.dataset.tableId);
  const fresh = table.dataset.rzKey !== key;
  const missing = cells.some((c) => !c.querySelector(':scope > .rz-handle'));
  if (!fresh && !missing) return;

  table.dataset.rzKey = key;
  table.classList.add('rz-table');
  cells.forEach((cell) => {
    if (cell.querySelector(':scope > .rz-handle')) return;
    if (getComputedStyle(cell).position === 'static') cell.style.position = 'relative';
    const handle = document.createElement('span');
    handle.className = 'rz-handle';
    handle.setAttribute('aria-hidden', 'true');
    handle.title = 'Drag to resize. Double-click to reset this table.';
    handle.addEventListener('pointerdown', (e) => startDrag(e, table, cell));
    handle.addEventListener('click', (e) => e.stopPropagation());
    handle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetTable(table);
    });
    cell.appendChild(handle);
  });

  if (fresh) {
    const saved = readWidths(storage(), key);
    if (Object.keys(saved).length > 0) {
      if (!freeze(table, saved)) delete table.dataset.rzKey; // hidden for now: retry on a later scan
    } else if (table.classList.contains('rz-fixed')) unfreeze(table);
  }
}

/** Pin every column to a pixel width (saved where known, else what it renders at now). */
function freeze(table: HTMLTableElement, saved: WidthMap): boolean {
  const cells = headerCells(table);
  if (!cells || table.offsetWidth === 0) return false; // hidden (inactive tab): try again on next render
  const keys = columnKeys(cells.map(labelOf));
  const measured = cells.map((c) => c.getBoundingClientRect().width);
  let total = 0;
  cells.forEach((cell, i) => {
    if (cell.dataset.rzOrig === undefined) cell.dataset.rzOrig = cell.style.width;
    const w = Math.max(MIN_COL_WIDTH, Math.round(saved[keys[i]!] ?? measured[i]!));
    cell.style.width = `${w}px`;
    total += w;
  });
  if (table.dataset.rzOrigWidth === undefined) table.dataset.rzOrigWidth = table.style.width;
  table.style.tableLayout = 'fixed';
  table.style.width = `${total}px`;
  table.classList.add('rz-fixed');
  const parent = table.parentElement;
  if (parent && !parent.dataset.rzScroll && getComputedStyle(parent).overflowX === 'visible') {
    parent.dataset.rzScroll = '1';
    parent.style.overflowX = 'auto';
  }
  return true;
}

function unfreeze(table: HTMLTableElement): void {
  headerCells(table)?.forEach((cell) => {
    cell.style.width = cell.dataset.rzOrig ?? '';
    delete cell.dataset.rzOrig;
  });
  table.style.tableLayout = '';
  table.style.width = table.dataset.rzOrigWidth ?? '';
  delete table.dataset.rzOrigWidth;
  table.classList.remove('rz-fixed');
}

function currentWidths(table: HTMLTableElement): WidthMap {
  const cells = headerCells(table) ?? [];
  const keys = columnKeys(cells.map(labelOf));
  const out: WidthMap = {};
  cells.forEach((c, i) => (out[keys[i]!] = Math.round(c.getBoundingClientRect().width)));
  return out;
}

function startDrag(e: PointerEvent, table: HTMLTableElement, cell: HTMLTableCellElement): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  if (!table.classList.contains('rz-fixed') && !freeze(table, {})) return;
  const handle = e.currentTarget as HTMLElement;
  handle.setPointerCapture(e.pointerId);
  const startX = e.clientX;
  const startW = cell.getBoundingClientRect().width;
  const startTable = table.getBoundingClientRect().width;
  document.body.classList.add('rz-dragging');
  handle.classList.add('active');

  const onMove = (ev: PointerEvent) => {
    const w = Math.max(MIN_COL_WIDTH, Math.round(startW + ev.clientX - startX));
    cell.style.width = `${w}px`;
    table.style.width = `${Math.round(startTable + w - startW)}px`;
  };
  const onUp = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
    document.body.classList.remove('rz-dragging');
    handle.classList.remove('active');
    if (table.dataset.rzKey) writeWidths(storage(), table.dataset.rzKey, currentWidths(table));
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
}

function resetTable(table: HTMLTableElement): void {
  if (table.dataset.rzKey) writeWidths(storage(), table.dataset.rzKey, {});
  unfreeze(table);
}
