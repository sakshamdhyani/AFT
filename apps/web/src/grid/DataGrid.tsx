import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { GridRow } from '../api/entities';
import { Checkbox } from '../components/controls';
import { Spinner } from '../components/ui';
import { formatMetric, metricTone } from './format';
import type { ColumnDef } from './types';

export const PAGE_SIZES = [25, 50, 100, 250, 500, 1000];

export interface DataGridProps {
  rows: GridRow[];
  totals: Record<string, unknown>;
  total: number;
  loading: boolean;
  fetching: boolean;
  columns: ColumnDef[];
  stripe: boolean;
  sort: { column: string; dir: 'asc' | 'desc' } | null;
  onSort: (column: string) => void;
  widths: Record<string, number>;
  onResize: (column: string, width: number) => void;
  onReorder: (from: string, to: string) => void;
  selectable: boolean;
  selected: Set<string>;
  onSelect: (s: Set<string>) => void;
  nameCell: (row: GridRow) => ReactNode;
  rowMenu?: (row: GridRow) => ReactNode;
  page: number;
  perPage: number;
  onPage: (p: number) => void;
  onPerPage: (n: number) => void;
  onExport: () => void;
  empty: ReactNode;
}

function cell(c: ColumnDef, row: GridRow): ReactNode {
  const v = row[c.key];
  if (c.render) return c.render(v, row);
  if (c.metric) return <span className={metricTone(v, c.metric)}>{formatMetric(v, c.metric)}</span>;
  if (v === null || v === undefined) return '';
  return String(v);
}

/**
 * Entity grid (docs/AFT-UI-spec.md §2.1): sortable, resizable and reorderable headers,
 * profitability stripe, sticky totals row, pager with page sizes and CSV export.
 */
export function DataGrid(p: DataGridProps) {
  const [drag, setDrag] = useState<string | null>(null);
  const resizing = useRef<{ key: string; startX: number; startW: number } | null>(null);

  const allOnPage = p.rows.length > 0 && p.rows.every((r) => p.selected.has(r.id));
  const someOnPage = p.rows.some((r) => p.selected.has(r.id));
  const first = p.total === 0 ? 0 : (p.page - 1) * p.perPage + 1;
  const last = Math.min(p.page * p.perPage, p.total);
  const pages = Math.max(1, Math.ceil(p.total / p.perPage));

  const startResize = (e: React.PointerEvent, key: string) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.target as HTMLElement).closest('th')!;
    resizing.current = { key, startX: e.clientX, startW: th.getBoundingClientRect().width };
    const onMove = (ev: PointerEvent) => {
      const r = resizing.current;
      if (!r) return;
      th.style.width = `${Math.max(60, r.startW + ev.clientX - r.startX)}px`;
    };
    const onUp = (ev: PointerEvent) => {
      const r = resizing.current;
      resizing.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (r) p.onResize(r.key, Math.round(Math.max(60, r.startW + ev.clientX - r.startX)));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const header = (
    key: string,
    label: ReactNode,
    opts: { width?: number; align?: string; draggable?: boolean },
  ) => {
    const sorted = p.sort?.column === key ? p.sort.dir : null;
    return (
      <th
        key={key}
        style={{ width: p.widths[key] ?? opts.width }}
        className={`${opts.align === 'right' ? 'num' : ''} ${drag === key ? 'dragging' : ''}`}
        draggable={opts.draggable}
        onDragStart={(e) => {
          setDrag(key);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (drag && opts.draggable) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (drag && drag !== key) p.onReorder(drag, key);
          setDrag(null);
        }}
        onDragEnd={() => setDrag(null)}
        aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
      >
        <button type="button" className="th-sort" onClick={() => p.onSort(key)} title="Sort">
          <span>{label}</span>
          {sorted === 'asc' && <ArrowUp size={12} />}
          {sorted === 'desc' && <ArrowDown size={12} />}
        </button>
        <span
          className="th-resize"
          onPointerDown={(e) => startResize(e, key)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            p.onResize(key, 0);
          }}
          title="Drag to resize. Double-click to reset."
          aria-hidden
        />
      </th>
    );
  };

  return (
    <div className="grid-wrap" tabIndex={0} role="region" aria-label="Table">
      <div className={`grid-scroll ${p.fetching ? 'fetching' : ''}`}>
        <table className="table data-grid">
          <thead>
            <tr>
              {p.selectable && (
                <th className="col-check">
                  <Checkbox
                    aria-label="Select all on this page"
                    checked={allOnPage}
                    indeterminate={!allOnPage && someOnPage}
                    onChange={(on) => {
                      const n = new Set(p.selected);
                      for (const r of p.rows) {
                        if (on) n.add(r.id);
                        else n.delete(r.id);
                      }
                      p.onSelect(n);
                    }}
                  />
                </th>
              )}
              {header('id', 'ID', { width: 70 })}
              {header('name', 'Name', { width: 260 })}
              {p.rowMenu && <th className="col-menu" aria-label="Menu" />}
              {p.columns.map((c) =>
                header(c.key, c.label, {
                  width: c.width,
                  align: c.align ?? (c.metric ? 'right' : 'left'),
                  draggable: true,
                }),
              )}
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r) => {
              const prof = Number(r.profitability ?? 0);
              const stripe = p.stripe ? (prof > 0 ? 'stripe-pos' : prof < 0 ? 'stripe-neg' : '') : '';
              return (
                <tr key={r.id} className={`${stripe} ${r.state === 'disabled' ? 'row-disabled' : ''}`}>
                  {p.selectable && (
                    <td className="col-check">
                      <Checkbox
                        aria-label={`Select ${r.name}`}
                        checked={p.selected.has(r.id)}
                        onChange={(on) => {
                          const n = new Set(p.selected);
                          if (on) n.add(r.id);
                          else n.delete(r.id);
                          p.onSelect(n);
                        }}
                      />
                    </td>
                  )}
                  <td className="muted">{r.id}</td>
                  <td className="col-name">{p.nameCell(r)}</td>
                  {p.rowMenu && <td className="col-menu">{p.rowMenu(r)}</td>}
                  {p.columns.map((c) => (
                    <td
                      key={c.key}
                      className={(c.align ?? (c.metric ? 'right' : 'left')) === 'right' ? 'num' : ''}
                    >
                      {cell(c, r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {p.rows.length > 0 && (
            <tfoot>
              <tr>
                {p.selectable && <td />}
                <td />
                <td className="totals-label">Total</td>
                {p.rowMenu && <td />}
                {p.columns.map((c) => (
                  <td key={c.key} className={c.metric ? 'num' : ''}>
                    {c.metric ? (
                      <span className={metricTone(p.totals[c.key], c.metric)}>
                        {formatMetric(p.totals[c.key], c.metric)}
                      </span>
                    ) : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
        {p.loading && <Spinner />}
        {!p.loading && p.rows.length === 0 && <div className="grid-empty">{p.empty}</div>}
      </div>
      <div className="grid-footer">
        <button
          type="button"
          className="icon-btn small"
          aria-label="Previous page"
          disabled={p.page <= 1}
          onClick={() => p.onPage(p.page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          className="icon-btn small"
          aria-label="Next page"
          disabled={p.page >= pages}
          onClick={() => p.onPage(p.page + 1)}
        >
          <ChevronRight size={16} />
        </button>
        <select
          className="input input-sm"
          aria-label="Rows per page"
          value={p.perPage}
          onChange={(e) => p.onPerPage(Number(e.target.value))}
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="muted">
          {first.toLocaleString()} - {last.toLocaleString()} of {p.total.toLocaleString()}
        </span>
        <span className="grow" />
        <button type="button" className="btn btn-ghost" onClick={p.onExport} disabled={!p.total}>
          <Download size={15} /> Export CSV
        </button>
      </div>
    </div>
  );
}
