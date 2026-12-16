import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, useMetrics, type MetricInfo } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Segmented } from '../../components/controls';
import { DateRangePicker } from '../../components/DateRangePicker';
import { Modal } from '../../components/Modal';
import { Button, Field, Input, PageHeader, Select, Spinner } from '../../components/ui';
import { formatMetric, metricTone } from '../../grid/format';
import { resolveRange, type RangeState } from '../../lib/dates';
import { toast } from '../../lib/toast';
import { useUiSettings, type UiSettings } from '../settings/uiSettings';
import {
  DIM_OP_LABELS,
  dimText,
  isMetricFilter,
  metricMap,
  runReport,
  useDimensions,
  useSavedReports,
  type DimFilter,
  type DimOp,
  type Dimension,
  type MetricOp,
  type ReportDefinition,
  type ReportFilter,
  type ReportResult,
} from './reportApi';

const DEFAULT_METRICS = [
  'clicks',
  'uc_campaign',
  'conversions',
  'revenue_confirmed',
  'cost',
  'profit_confirmed',
  'roi_confirmed',
];
const TREE_PAGE = 25;
const TABLE_PAGE = 100;
const DIM_OPS = Object.keys(DIM_OP_LABELS) as DimOp[];
const TIME_OPS: DimOp[] = ['equals', 'not_equals', 'in', 'not_in'];
const METRIC_OPS: MetricOp[] = ['>', '>=', '<', '<=', '='];

interface Builder {
  range: RangeState;
  groupings: string[];
  metrics: string[];
  filters: ReportFilter[];
  conversion_date: 'conversion' | 'click';
  display: 'tree' | 'table';
  sort: { column: string; dir: 'asc' | 'desc' } | null;
}

/** A new report starts from Settings → System defaults (display, conversion date). */
const blank = (ui?: UiSettings): Builder => ({
  range: { preset: 'last_7' },
  groupings: ['campaign'],
  metrics: DEFAULT_METRICS,
  filters: [],
  conversion_date: ui?.report_conversion_date ?? 'conversion',
  display: ui?.report_display ?? 'tree',
  sort: null,
});

/** Report builder (docs/build/06 §4, AFT-UI-spec §8.9): groupings, metrics, filters, tree or table. */
export function ReportBuilderPage() {
  const { id } = useParams();
  const me = useCurrentUser();
  const tz = me.user.timezone;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const dims = useDimensions();
  const metrics = useMetrics();
  const saved = useSavedReports();
  const current = id ? saved.data?.find((s) => s.id === id) : undefined;
  const ui = useUiSettings().data;
  const [b, setB] = useState<Builder>(() => blank(ui));
  const [run, setRun] = useState<{ def: ReportDefinition; display: 'tree' | 'table' } | null>(null);
  const [saveOpen, setSaveOpen] = useState<'save' | 'save_as' | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Load a saved report (or reset for a new one) when the route changes.
  useEffect(() => {
    if (!id) {
      setB(blank(ui));
      setRun(null);
      return;
    }
    if (!current) return;
    const d = current.definition;
    const next: Builder = {
      range: (d as ReportDefinition & { range_state?: RangeState }).range_state ?? { preset: 'last_7' },
      groupings: d.groupings,
      metrics: d.metrics,
      filters: d.filters,
      conversion_date: d.conversion_date,
      display: d.display ?? 'tree',
      sort: d.sort ?? null,
    };
    setB(next);
    setRun({ def: toDefinition(next, tz), display: next.display });
  }, [id, current?.id]);

  // Settings may arrive after the page: apply their defaults to a new, not yet run report.
  useEffect(() => {
    if (ui && !id && !run)
      setB((x) => ({ ...x, conversion_date: ui.report_conversion_date, display: ui.report_display }));
  }, [ui]);

  const dimMap = useMemo(() => new Map((dims.data ?? []).map((d) => [d.key, d])), [dims.data]);
  const reg = metricMap(metrics.data);
  const set = (patch: Partial<Builder>) => setB((x) => ({ ...x, ...patch }));
  const build = () => setRun({ def: toDefinition(b, tz), display: b.display });

  const saveReport = async (name: string, asNew: boolean) => {
    const body = { name, definition: { ...toDefinition(b, tz), range_state: b.range } };
    try {
      if (current && !asNew) {
        await api(`/saved-reports/${current.id}`, { method: 'PATCH', body });
        toast.success('Report saved');
      } else {
        const r = await api<{ id: string }>('/saved-reports', { method: 'POST', body });
        toast.success('Report saved to the sidebar');
        navigate(`/reports/saved/${r.id}`);
      }
      void qc.invalidateQueries({ queryKey: ['saved-reports'] });
      setSaveOpen(null);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const remove = async () => {
    if (!current || !confirm(`Delete the saved report "${current.name}"?`)) return;
    try {
      await api(`/saved-reports/${current.id}`, { method: 'DELETE' });
      void qc.invalidateQueries({ queryKey: ['saved-reports'] });
      toast.success('Report deleted');
      navigate('/reports/new');
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  if (id && saved.isSuccess && !current)
    return <div className="empty-state">This saved report does not exist.</div>;
  if (!dims.data || !metrics.data) return <Spinner />;

  return (
    <>
      <PageHeader title={current?.name ?? 'Create report'}>
        {current && (
          <Button variant="ghost" className="text-danger" onClick={() => void remove()}>
            <Trash2 size={15} /> Delete
          </Button>
        )}
        <Button onClick={() => setExportOpen(true)}>
          <Download size={15} /> Export
        </Button>
        {current && (
          <Button onClick={() => setSaveOpen('save_as')}>
            <Save size={15} /> Save as
          </Button>
        )}
        <Button onClick={() => setSaveOpen('save')}>
          <Save size={15} /> Save
        </Button>
        <Button variant="primary" onClick={build}>
          <Play size={15} /> Build report
        </Button>
      </PageHeader>

      <div className="report-config card">
        <div className="report-row">
          <span className="report-label">Group by</span>
          <ChipList
            items={b.groupings}
            label={(k) => dimMap.get(k)?.label ?? k}
            onChange={(v) =>
              set({
                groupings: v,
                sort:
                  b.sort && !v.includes(b.sort.column) && !b.metrics.includes(b.sort.column) ? null : b.sort,
              })
            }
          />
          {b.groupings.length < 5 && (
            <DimPicker
              dims={dims.data.filter((d) => !b.groupings.includes(d.key))}
              onPick={(k) => set({ groupings: [...b.groupings, k] })}
              label="Add grouping"
            />
          )}
        </div>
        <div className="report-row">
          <span className="report-label">Metrics</span>
          <ChipList
            items={b.metrics}
            label={(k) => reg.get(k)?.label ?? k}
            onChange={(v) => set({ metrics: v })}
          />
          <Select
            aria-label="Add metric"
            value=""
            style={{ width: 180 }}
            onChange={(e) => e.target.value && set({ metrics: [...b.metrics, e.target.value] })}
          >
            <option value="">+ Add metric</option>
            {metrics.data
              .filter((m) => !b.metrics.includes(m.key))
              .map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
          </Select>
        </div>
        <div className="report-row align-start">
          <span className="report-label">Filters</span>
          <div className="report-filters">
            {b.filters.map((f, i) => (
              <FilterEditor
                key={i}
                f={f}
                dims={dims.data}
                metrics={metrics.data}
                onChange={(nf) => set({ filters: b.filters.map((x, j) => (j === i ? nf : x)) })}
                onRemove={() => set({ filters: b.filters.filter((_, j) => j !== i) })}
              />
            ))}
            <Button
              variant="ghost"
              onClick={() => set({ filters: [...b.filters, { field: 'country', op: 'equals', value: '' }] })}
            >
              <Plus size={14} /> Add filter
            </Button>
          </div>
        </div>
        <div className="report-row">
          <span className="report-label">Period</span>
          <DateRangePicker value={b.range} onChange={(r) => set({ range: r })} tz={tz} />
          <Segmented
            name="Conversion date"
            value={b.conversion_date}
            onChange={(v) => set({ conversion_date: v })}
            options={[
              { value: 'conversion', label: 'By conversion date' },
              { value: 'click', label: 'By click date' },
            ]}
          />
          <Segmented
            name="Display"
            value={b.display}
            onChange={(v) => {
              set({ display: v });
              if (run) setRun({ ...run, display: v });
            }}
            options={[
              { value: 'tree', label: 'Tree' },
              { value: 'table', label: 'Table' },
            ]}
          />
        </div>
        <p className="muted small">
          Tracking, country and time groupings come from hourly totals and are fast. Others (sub IDs, OS,
          city…) read every click and can take longer on long periods.
        </p>
      </div>

      {run ? (
        run.display === 'tree' ? (
          <TreeReport def={run.def} reg={reg} onFull={() => setRun({ ...run, display: 'table' })} />
        ) : (
          <TableReport
            def={run.def}
            reg={reg}
            onSort={(s) => {
              set({ sort: s });
              setRun({ ...run, def: { ...run.def, sort: s } });
            }}
          />
        )
      ) : (
        <div className="empty-state">Choose groupings and metrics, then press Build report.</div>
      )}

      {saveOpen && (
        <SaveDialog
          initial={saveOpen === 'save' ? (current?.name ?? '') : `${current?.name ?? 'Report'} copy`}
          onClose={() => setSaveOpen(null)}
          onSave={(n) => void saveReport(n, saveOpen === 'save_as')}
        />
      )}
      {exportOpen && (
        <ExportDialog
          initial={current?.name ?? 'Report'}
          def={toDefinition(b, tz)}
          onClose={() => setExportOpen(false)}
          onDone={() => {
            setExportOpen(false);
            navigate('/reports/exports');
          }}
        />
      )}
    </>
  );
}

function toDefinition(b: Builder, tz: string): ReportDefinition {
  const r = resolveRange(b.range, tz);
  return {
    range: r ? { ...r, tz } : null,
    groupings: b.groupings,
    metrics: b.metrics,
    filters: b.filters.filter(
      (f) =>
        isMetricFilter(f) ||
        f.op === 'is_empty' ||
        f.op === 'is_not_empty' ||
        (Array.isArray(f.value) ? f.value.length : f.value),
    ),
    conversion_date: b.conversion_date,
    sort: b.sort,
    display: b.display,
  };
}

function ChipList({
  items,
  label,
  onChange,
}: {
  items: string[];
  label: (k: string) => string;
  onChange: (v: string[]) => void;
}) {
  const move = (i: number, d: -1 | 1) => {
    const n = [...items];
    [n[i], n[i + d]] = [n[i + d]!, n[i]!];
    onChange(n);
  };
  return (
    <div className="chip-row report-chips">
      {items.map((k, i) => (
        <span key={k} className="chip chip-lg">
          {i > 0 && (
            <button type="button" aria-label={`Move ${label(k)} left`} onClick={() => move(i, -1)}>
              <ArrowUp size={12} style={{ transform: 'rotate(-90deg)' }} />
            </button>
          )}
          {label(k)}
          {i < items.length - 1 && (
            <button type="button" aria-label={`Move ${label(k)} right`} onClick={() => move(i, 1)}>
              <ArrowDown size={12} style={{ transform: 'rotate(-90deg)' }} />
            </button>
          )}
          {items.length > 1 && (
            <button
              type="button"
              aria-label={`Remove ${label(k)}`}
              onClick={() => onChange(items.filter((x) => x !== k))}
            >
              <X size={12} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

function DimPicker({
  dims,
  onPick,
  label,
}: {
  dims: Dimension[];
  onPick: (k: string) => void;
  label: string;
}) {
  const groups = [...new Set(dims.map((d) => d.group))];
  return (
    <Select
      aria-label={label}
      value=""
      style={{ width: 180 }}
      onChange={(e) => e.target.value && onPick(e.target.value)}
    >
      <option value="">+ {label}</option>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {dims
            .filter((d) => d.group === g)
            .map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  );
}

function FilterEditor({
  f,
  dims,
  metrics,
  onChange,
  onRemove,
}: {
  f: ReportFilter;
  dims: Dimension[];
  metrics: MetricInfo[];
  onChange: (f: ReportFilter) => void;
  onRemove: () => void;
}) {
  const fieldValue = isMetricFilter(f) ? `m:${f.metric}` : `d:${f.field}`;
  const dim = !isMetricFilter(f) ? dims.find((d) => d.key === f.field) : undefined;
  const ops = dim?.time ? TIME_OPS : DIM_OPS;
  const multi = !isMetricFilter(f) && (f.op === 'in' || f.op === 'not_in');
  const noValue = !isMetricFilter(f) && (f.op === 'is_empty' || f.op === 'is_not_empty');
  return (
    <div className="filter-line">
      <Select
        aria-label="Filter field"
        value={fieldValue}
        style={{ width: 190 }}
        onChange={(e) => {
          const [t, k] = [e.target.value.slice(0, 1), e.target.value.slice(2)];
          if (t === 'm') onChange({ metric: k, op: '>', value: 0 });
          else onChange({ field: k, op: 'equals', value: '' });
        }}
      >
        <optgroup label="Dimensions">
          {dims.map((d) => (
            <option key={d.key} value={`d:${d.key}`}>
              {d.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Metrics">
          {metrics.map((m) => (
            <option key={m.key} value={`m:${m.key}`}>
              {m.label}
            </option>
          ))}
        </optgroup>
      </Select>
      {isMetricFilter(f) ? (
        <>
          <Select
            aria-label="Operator"
            value={f.op}
            style={{ width: 70 }}
            onChange={(e) => onChange({ ...f, op: e.target.value as MetricOp })}
          >
            {METRIC_OPS.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
          <Input
            aria-label="Filter value"
            type="number"
            style={{ width: 140 }}
            value={String(f.value)}
            onChange={(e) => onChange({ ...f, value: Number(e.target.value) })}
          />
        </>
      ) : (
        <>
          <Select
            aria-label="Operator"
            value={f.op}
            style={{ width: 170 }}
            onChange={(e) => {
              const op = e.target.value as DimOp;
              const wasMulti = f.op === 'in' || f.op === 'not_in';
              const isMulti = op === 'in' || op === 'not_in';
              const v =
                wasMulti === isMulti
                  ? f.value
                  : isMulti
                    ? f.value
                      ? [String(f.value)]
                      : []
                    : Array.isArray(f.value)
                      ? f.value.join(', ')
                      : f.value;
              onChange({ ...f, op, value: v } as DimFilter);
            }}
          >
            {ops.map((o) => (
              <option key={o} value={o}>
                {DIM_OP_LABELS[o]}
              </option>
            ))}
          </Select>
          {!noValue && (
            <Input
              aria-label="Filter value"
              style={{ width: 220 }}
              placeholder={multi ? 'Comma-separated values' : dim?.key === 'country' ? 'e.g. US' : 'Value'}
              value={Array.isArray(f.value) ? f.value.join(', ') : (f.value ?? '')}
              onChange={(e) =>
                onChange({
                  ...f,
                  value: multi
                    ? e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : e.target.value,
                })
              }
            />
          )}
        </>
      )}
      <button type="button" className="icon-btn tiny" aria-label="Remove filter" onClick={onRemove}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

function MetricCells({
  row,
  metrics,
  reg,
}: {
  row: Record<string, unknown>;
  metrics: string[];
  reg: Map<string, MetricInfo>;
}) {
  return (
    <>
      {metrics.map((k) => {
        const m = reg.get(k);
        return (
          <td key={k} className="num">
            {m ? (
              <span className={metricTone(row[k], m)}>{formatMetric(row[k], m)}</span>
            ) : (
              String(row[k] ?? '')
            )}
          </td>
        );
      })}
    </>
  );
}

function ReportStatus({ res, extra }: { res?: ReportResult; extra?: React.ReactNode }) {
  if (!res) return null;
  return (
    <div className="grid-footer">
      <span className="muted small">
        {res.total} row(s) · {res.source === 'rollup' ? 'from hourly totals' : 'from raw clicks'}
      </span>
      <span className="grow" />
      {extra}
    </div>
  );
}

function TableReport({
  def,
  reg,
  onSort,
}: {
  def: ReportDefinition;
  reg: Map<string, MetricInfo>;
  onSort: (s: { column: string; dir: 'asc' | 'desc' }) => void;
}) {
  const dims = useDimensions().data ?? [];
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [def]);
  const q = useQuery({
    queryKey: ['report', 'table', def, page],
    queryFn: () => runReport(def, page, TABLE_PAGE),
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / TABLE_PAGE));
  const head = (k: string, label: string, num: boolean) => {
    const active = def.sort?.column === k;
    return (
      <th key={k} className={`sortable ${num ? 'num' : ''}`}>
        <button
          type="button"
          onClick={() => onSort({ column: k, dir: active && def.sort?.dir === 'desc' ? 'asc' : 'desc' })}
        >
          {label} {active ? (def.sort?.dir === 'desc' ? '↓' : '↑') : ''}
        </button>
      </th>
    );
  };
  if (q.isError) return <div className="form-error">{errorText(q.error)}</div>;
  if (!q.data) return <Spinner />;
  return (
    <>
      <div className="grid-wrap" tabIndex={0} role="region" aria-label="Table">
        <table className="table grid">
          <thead>
            <tr>
              {def.groupings.map((g) => head(g, dims.find((d) => d.key === g)?.label ?? g, false))}
              {def.metrics.map((m) => head(m, reg.get(m)?.label ?? m, true))}
            </tr>
          </thead>
          <tbody>
            {q.data.rows.map((r, i) => (
              <tr key={i}>
                {def.groupings.map((g) => (
                  <td key={g}>{dimText(g, r)}</td>
                ))}
                <MetricCells row={r} metrics={def.metrics} reg={reg} />
              </tr>
            ))}
          </tbody>
          {q.data.rows.length > 0 && (
            <tfoot>
              <tr>
                <td className="totals-label">Total</td>
                {def.groupings.slice(1).map((g) => (
                  <td key={g} />
                ))}
                <MetricCells row={q.data.totals} metrics={def.metrics} reg={reg} />
              </tr>
            </tfoot>
          )}
        </table>
        {!q.data.rows.length && <div className="grid-empty">No data for this period and filters.</div>}
      </div>
      <ReportStatus
        res={q.data}
        extra={
          pages > 1 && (
            <div className="pager">
              <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className="muted small">
                Page {page} of {pages}
              </span>
              <Button variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )
        }
      />
    </>
  );
}

/** Drill-down: the first level loads now, each node loads its children when opened. */
function TreeReport({
  def,
  reg,
  onFull,
}: {
  def: ReportDefinition;
  reg: Map<string, MetricInfo>;
  onFull: () => void;
}) {
  const dims = useDimensions().data ?? [];
  const top = useQuery({
    queryKey: ['report', 'tree', def],
    queryFn: () => runReport({ ...def, groupings: def.groupings.slice(0, 1) }, 1, TREE_PAGE),
  });
  if (top.isError) return <div className="form-error">{errorText(top.error)}</div>;
  if (!top.data) return <Spinner />;
  const label = def.groupings.map((g) => dims.find((d) => d.key === g)?.label ?? g).join(' › ');
  return (
    <>
      <div className="grid-wrap" tabIndex={0} role="region" aria-label="Table">
        <table className="table grid tree-table">
          <thead>
            <tr>
              <th>{label}</th>
              {def.metrics.map((m) => (
                <th key={m} className="num">
                  {reg.get(m)?.label ?? m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <TreeLevel
              def={def}
              level={0}
              path={[]}
              rows={top.data.rows}
              total={top.data.total}
              reg={reg}
              onFull={onFull}
            />
          </tbody>
          {top.data.rows.length > 0 && (
            <tfoot>
              <tr>
                <td className="totals-label">Total</td>
                <MetricCells row={top.data.totals} metrics={def.metrics} reg={reg} />
              </tr>
            </tfoot>
          )}
        </table>
        {!top.data.rows.length && <div className="grid-empty">No data for this period and filters.</div>}
      </div>
      <ReportStatus
        res={top.data}
        extra={
          <Button variant="ghost" onClick={onFull}>
            Full report
          </Button>
        }
      />
    </>
  );
}

function TreeLevel({
  def,
  level,
  path,
  rows,
  total,
  reg,
  onFull,
}: {
  def: ReportDefinition;
  level: number;
  path: DimFilter[];
  rows: Record<string, unknown>[];
  total: number;
  reg: Map<string, MetricInfo>;
  onFull: () => void;
}) {
  const g = def.groupings[level]!;
  return (
    <>
      {rows.map((r, i) => (
        <TreeNode
          key={`${level}-${i}-${String(r[g])}`}
          def={def}
          level={level}
          path={path}
          row={r}
          reg={reg}
          onFull={onFull}
        />
      ))}
      {total > rows.length && (
        <tr className="tree-more">
          <td colSpan={def.metrics.length + 1} style={{ paddingLeft: 12 + level * 20 }}>
            <span className="muted small">{total - rows.length} more row(s). </span>
            <button type="button" className="link small" onClick={onFull}>
              Open the full report
            </button>
          </td>
        </tr>
      )}
    </>
  );
}

function TreeNode({
  def,
  level,
  path,
  row,
  reg,
  onFull,
}: {
  def: ReportDefinition;
  level: number;
  path: DimFilter[];
  row: Record<string, unknown>;
  reg: Map<string, MetricInfo>;
  onFull: () => void;
}) {
  const [open, setOpen] = useState(false);
  const g = def.groupings[level]!;
  const leaf = level === def.groupings.length - 1;
  const v = row[g];
  const here: DimFilter =
    v === null || v === undefined || v === ''
      ? { field: g, op: 'is_empty' }
      : { field: g, op: 'equals', value: String(v) };
  const childPath = [...path, here];
  const kids = useQuery({
    queryKey: ['report', 'tree', def, childPath],
    queryFn: () =>
      runReport(
        {
          ...def,
          groupings: def.groupings.slice(level + 1, level + 2),
          filters: [...def.filters, ...childPath],
        },
        1,
        TREE_PAGE,
        false,
      ),
    enabled: open && !leaf,
  });
  return (
    <>
      <tr className={`tree-row level-${level}`}>
        <td style={{ paddingLeft: 8 + level * 20 }}>
          {leaf ? (
            <span className="tree-spacer" />
          ) : (
            <button
              type="button"
              className="tree-toggle"
              aria-expanded={open}
              aria-label={open ? 'Collapse' : 'Expand'}
              onClick={() => setOpen(!open)}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
          {dimText(g, row)}
        </td>
        <MetricCells row={row} metrics={def.metrics} reg={reg} />
      </tr>
      {open && !leaf && kids.isLoading && (
        <tr>
          <td
            colSpan={def.metrics.length + 1}
            style={{ paddingLeft: 28 + level * 20 }}
            className="muted small"
          >
            Loading…
          </td>
        </tr>
      )}
      {open && !leaf && kids.isError && (
        <tr>
          <td colSpan={def.metrics.length + 1} className="text-danger small">
            {errorText(kids.error)}
          </td>
        </tr>
      )}
      {open && kids.data && (
        <TreeLevel
          def={{ ...def }}
          level={level + 1}
          path={childPath}
          rows={kids.data.rows.map((r) => ({ ...r }))}
          total={kids.data.total}
          reg={reg}
          onFull={onFull}
        />
      )}
    </>
  );
}

function SaveDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: string;
  onClose: () => void;
  onSave: (n: string) => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Modal
      open
      onClose={onClose}
      title="Save report"
      width={460}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Name" hint="Saved reports appear under Reports in the sidebar">
        <Input
          value={name}
          autoFocus
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && onSave(name.trim())}
        />
      </Field>
    </Modal>
  );
}

function ExportDialog({
  initial,
  def,
  onClose,
  onDone,
}: {
  initial: string;
  def: ReportDefinition;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(initial);
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'html'>('csv');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await api('/exports', {
        method: 'POST',
        body: { name: name.trim(), format, definition: { ...def, display: 'table' } },
      });
      toast.success('Export started. You will get a notification when it is ready.');
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Export report"
      width={460}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim() || busy} onClick={() => void go()}>
            {busy ? 'Starting…' : 'Export'}
          </Button>
        </>
      }
    >
      <Field label="File name">
        <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Format">
        <Segmented
          name="Format"
          value={format}
          onChange={setFormat}
          options={[
            { value: 'csv', label: 'CSV' },
            { value: 'xlsx', label: 'Excel' },
            { value: 'html', label: 'HTML' },
          ]}
        />
      </Field>
      <p className="muted small">
        The whole report is exported as a table, up to 1,000,000 rows. Files are kept for 7 days.
      </p>
    </Modal>
  );
}
