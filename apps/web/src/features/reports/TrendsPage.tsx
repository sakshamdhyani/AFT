import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Filter, RefreshCw, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { errorText, useMetrics, useOptions, type MetricInfo } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Checkbox, Segmented } from '../../components/controls';
import { DateRangePicker } from '../../components/DateRangePicker';
import { Modal } from '../../components/Modal';
import { MultiSelect } from '../../components/MultiSelect';
import { StatsChart } from '../../components/StatsChart';
import { Button, PageHeader, Spinner } from '../../components/ui';
import { download, formatMetric, metricTone, toCsv } from '../../grid/format';
import { COUNTRIES } from '../../lib/countries';
import { resolveRange, type RangeState } from '../../lib/dates';
import { useSavedView } from '../../lib/useSavedView';
import {
  dimText,
  fillSeries,
  metricMap,
  runReport,
  type DimFilter,
  type ReportDefinition,
} from './reportApi';

type Period = 'month' | 'weekday' | 'date' | 'hour_of_day';
const PERIODS: { value: Period; label: string }[] = [
  { value: 'month', label: 'Months' },
  { value: 'weekday', label: 'Weekdays' },
  { value: 'date', label: 'Days' },
  { value: 'hour_of_day', label: 'Hours' },
];
const DEFAULT_SERIES = [
  'clicks',
  'uc_global',
  'conversions',
  'revenue_all',
  'cost',
  'profit_all',
  'cr',
  'epc_all',
  'roi_all',
  'cpa',
];
type FilterKey = 'campaign' | 'source' | 'offer' | 'landing' | 'country';

/** Trends (docs/AFT-UI-spec.md §4.12): the same metrics by month, weekday, day or hour of day. */
export function TrendsPage() {
  const me = useCurrentUser();
  const tz = me.user.timezone;
  const metrics = useMetrics();
  const reg = metricMap(metrics.data);
  const view = useSavedView('trends', {
    period: 'date' as Period,
    range: { preset: 'last_7' } as RangeState,
    series: DEFAULT_SERIES,
  });
  const [filters, setFilters] = useState<Partial<Record<FilterKey, string[]>>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [gear, setGear] = useState(false);

  const range = resolveRange(view.value.range, tz);
  const series = view.value.series.filter((k) => reg.has(k));
  const dimFilters: DimFilter[] = Object.entries(filters)
    .filter(([, v]) => v && v.length)
    .map(([k, v]) => ({ field: k, op: 'in', value: v! }));
  const def: ReportDefinition = {
    range: range ? { ...range, tz } : null,
    groupings: [view.value.period],
    metrics: series.length ? series : ['clicks'],
    filters: dimFilters,
    conversion_date: 'conversion',
    sort: { column: view.value.period, dir: 'asc' },
  };
  const data = useQuery({
    queryKey: ['trends', def],
    queryFn: () => runReport(def, 1, 1000),
    enabled: !!metrics.data && !view.loading,
    placeholderData: keepPreviousData,
  });
  const ms = def.metrics.map((k) => reg.get(k)).filter((m): m is MetricInfo => !!m);
  const p = view.value.period;
  const rows = data.data ? fillSeries(data.data.rows, p, range) : [];
  const label = (r: Record<string, unknown>) => dimText(p, r);

  const exportCsv = () => {
    const header = [PERIODS.find((x) => x.value === p)!.label, ...ms.map((m) => m.label)];
    const body = rows.map((r) => [label(r), ...ms.map((m) => r[m.key] ?? 0)]);
    body.push(['Total', ...ms.map((m) => data.data?.totals[m.key] ?? '')]);
    download(`trends-${p}.csv`, toCsv(header, body));
  };

  return (
    <>
      <PageHeader title="Trends" />
      <div className="toolbar">
        <Segmented name="Period" value={p} onChange={(v) => view.set({ period: v })} options={PERIODS} />
        <Button onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
          <Filter size={15} /> Filters
          {dimFilters.length ? <span className="badge">{dimFilters.length}</span> : null}
        </Button>
        <DateRangePicker value={view.value.range} onChange={(r) => view.set({ range: r })} tz={tz} />
        <button className="icon-btn" aria-label="Refresh" onClick={() => void data.refetch()}>
          <RefreshCw size={16} className={data.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <button className="icon-btn" aria-label="Choose series" onClick={() => setGear(true)}>
          <Settings2 size={18} />
        </button>
      </div>
      {showFilters && <TrendFilters value={filters} onChange={setFilters} />}
      {data.isError && <div className="form-error">{errorText(data.error)}</div>}
      <div className="card chart-card">
        {data.data ? (
          <StatsChart data={rows} xKey={p} xLabel={(v) => label({ [p]: v })} metrics={ms} />
        ) : (
          <Spinner />
        )}
      </div>
      <div className="grid-wrap" tabIndex={0} role="region" aria-label="Table">
        <table className="table grid trend-table">
          <thead>
            <tr>
              <th>{PERIODS.find((x) => x.value === p)!.label.replace(/s$/, '')}</th>
              {ms.map((m) => (
                <th key={m.key} className="num">
                  {m.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{label(r)}</td>
                {ms.map((m) => (
                  <td key={m.key} className="num">
                    <span className={metricTone(r[m.key], m)}>{formatMetric(r[m.key] ?? 0, m)}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {data.data && (
            <tfoot>
              <tr>
                <td className="totals-label">Total</td>
                {ms.map((m) => (
                  <td key={m.key} className="num">
                    <span className={metricTone(data.data!.totals[m.key], m)}>
                      {formatMetric(data.data!.totals[m.key], m)}
                    </span>
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="grid-footer">
        <span className="grow" />
        <Button variant="ghost" onClick={exportCsv} disabled={!rows.length}>
          <Download size={15} /> Export CSV
        </Button>
      </div>
      {gear && (
        <SeriesPicker
          metrics={metrics.data ?? []}
          value={view.value.series}
          onClose={() => setGear(false)}
          onSave={(s) => {
            view.set({ series: s });
            setGear(false);
          }}
        />
      )}
    </>
  );
}

function TrendFilters({
  value,
  onChange,
}: {
  value: Partial<Record<FilterKey, string[]>>;
  onChange: (v: Partial<Record<FilterKey, string[]>>) => void;
}) {
  const [q, setQ] = useState<Partial<Record<string, string>>>({});
  const campaigns = useOptions('campaigns', q.campaign ?? '');
  const sources = useOptions('traffic-sources', q.source ?? '');
  const offers = useOptions('offers', q.offer ?? '');
  const landings = useOptions('landings', q.landing ?? '');
  const set = (k: FilterKey) => (v: string[]) => onChange({ ...value, [k]: v });
  const search = (k: string) => (s: string) => setQ({ ...q, [k]: s });
  return (
    <div className="filter-bar">
      <MultiSelect
        ariaLabel="Campaigns"
        allLabel="All campaigns"
        value={value.campaign ?? []}
        onChange={set('campaign')}
        options={campaigns.data ?? []}
        onSearch={search('campaign')}
      />
      <MultiSelect
        ariaLabel="Traffic sources"
        allLabel="All sources"
        value={value.source ?? []}
        onChange={set('source')}
        options={sources.data ?? []}
        onSearch={search('source')}
      />
      <MultiSelect
        ariaLabel="Offers"
        allLabel="All offers"
        value={value.offer ?? []}
        onChange={set('offer')}
        options={offers.data ?? []}
        onSearch={search('offer')}
      />
      <MultiSelect
        ariaLabel="Landing pages"
        allLabel="All landing pages"
        value={value.landing ?? []}
        onChange={set('landing')}
        options={landings.data ?? []}
        onSearch={search('landing')}
      />
      <MultiSelect
        ariaLabel="Countries"
        allLabel="All countries"
        value={value.country ?? []}
        onChange={set('country')}
        options={COUNTRIES.map((c) => ({ id: c.code, name: `${c.name} (${c.code})` }))}
      />
      {Object.values(value).some((v) => v?.length) && (
        <Button variant="ghost" onClick={() => onChange({})}>
          Clear
        </Button>
      )}
    </div>
  );
}

export function SeriesPicker({
  metrics,
  value,
  onClose,
  onSave,
  max = 12,
}: {
  metrics: MetricInfo[];
  value: string[];
  onClose: () => void;
  onSave: (v: string[]) => void;
  max?: number;
}) {
  const [v, setV] = useState(value);
  return (
    <Modal
      open
      onClose={onClose}
      title="Metrics"
      width={720}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!v.length} onClick={() => onSave(v)}>
            Apply
          </Button>
        </>
      }
    >
      <p className="muted small">Up to {max} metrics.</p>
      <div className="check-grid">
        {metrics.map((m) => (
          <Checkbox
            key={m.key}
            checked={v.includes(m.key)}
            onChange={(on) => setV(on ? (v.length < max ? [...v, m.key] : v) : v.filter((x) => x !== m.key))}
          >
            {m.label}
          </Checkbox>
        ))}
      </div>
    </Modal>
  );
}
