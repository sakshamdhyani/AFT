import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RefreshCw, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, useMetrics, useOptions, type MetricInfo } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Checkbox } from '../../components/controls';
import { DateRangePicker } from '../../components/DateRangePicker';
import { Modal } from '../../components/Modal';
import { MultiSelect } from '../../components/MultiSelect';
import { SERIES_COLORS, StatsChart } from '../../components/StatsChart';
import { Button, PageHeader, Spinner } from '../../components/ui';
import { formatMetric, metricTone } from '../../grid/format';
import { resolveRange, type RangeState } from '../../lib/dates';
import { useSavedView } from '../../lib/useSavedView';
import { dimText, fillSeries, metricMap } from '../reports/reportApi';

type Widget = 'campaign' | 'landing' | 'offer' | 'source' | 'country' | 'affiliate_network';
const WIDGETS: { key: Widget; label: string }[] = [
  { key: 'campaign', label: 'Campaign' },
  { key: 'landing', label: 'Landing page' },
  { key: 'offer', label: 'Offer' },
  { key: 'source', label: 'Traffic source' },
  { key: 'country', label: 'Country' },
  { key: 'affiliate_network', label: 'Affiliate network' },
];
const DEFAULT_TILES = [
  'clicks',
  'uc_campaign',
  'conversions',
  'cost',
  'revenue_confirmed',
  'profit_confirmed',
  'roi_confirmed',
];

interface DashboardData {
  tiles: Record<string, unknown>;
  granularity: 'hour' | 'date';
  series: Record<string, unknown>[];
  widgets: Partial<Record<Widget, { rows: Record<string, unknown>[]; totals: Record<string, unknown> }>>;
}

/** Dashboard (docs/AFT-UI-spec.md §4.1): KPI tiles, chart and top-10 widgets. */
export function DashboardPage() {
  const me = useCurrentUser();
  const tz = me.user.timezone;
  const metrics = useMetrics();
  const reg = metricMap(metrics.data);
  const view = useSavedView('dashboard', {
    tiles: DEFAULT_TILES,
    widgets: ['campaign', 'landing', 'offer', 'source', 'country'] as Widget[],
    range: { preset: 'today' } as RangeState,
    campaigns: [] as string[],
  });
  const [campSearch, setCampSearch] = useState('');
  const campaigns = useOptions('campaigns', campSearch);
  const [gear, setGear] = useState(false);
  const canReports =
    me.user.role === 'admin' || me.permissions.some((p) => p.section === 'reports' && p.level !== 'none');

  const range = resolveRange(view.value.range, tz) ?? {
    from: '2000-01-01',
    to: resolveRange({ preset: 'today' }, tz)!.to,
  };
  const tiles = view.value.tiles.filter((k) => reg.has(k));
  const body = {
    range: { ...range, tz },
    campaign_ids: view.value.campaigns,
    metrics: tiles.length ? tiles : ['clicks'],
    widgets: view.value.widgets,
  };
  const data = useQuery({
    queryKey: ['dashboard', body],
    queryFn: () => api<DashboardData>('/dashboard', { method: 'POST', body }),
    enabled: canReports && !!metrics.data && !view.loading,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  if (!canReports)
    return (
      <>
        <PageHeader title="Dashboard" />
        <div className="empty-state">Your account has no access to reports. Ask an administrator for it.</div>
      </>
    );

  const tileMetrics = tiles.map((k) => reg.get(k)!).filter(Boolean);
  const d = data.data;
  const xLabel = (v: unknown) =>
    d?.granularity === 'hour' ? String(v ?? '').slice(11) : String(v ?? '').slice(5);

  return (
    <>
      <PageHeader title="Dashboard" />
      <div className="toolbar">
        <MultiSelect
          ariaLabel="Campaigns"
          allLabel="All campaigns"
          value={view.value.campaigns}
          onChange={(v) => view.set({ campaigns: v })}
          options={campaigns.data ?? []}
          onSearch={setCampSearch}
        />
        <DateRangePicker value={view.value.range} onChange={(r) => view.set({ range: r })} tz={tz} />
        <button className="icon-btn" aria-label="Refresh" onClick={() => void data.refetch()}>
          <RefreshCw size={16} className={data.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <button className="icon-btn" aria-label="Dashboard settings" onClick={() => setGear(true)}>
          <Settings2 size={18} />
        </button>
      </div>
      {data.isError && <div className="form-error">{errorText(data.error)}</div>}
      <div className="kpi-tiles">
        {tileMetrics.map((m, i) => (
          <div
            key={m.key}
            className="kpi-tile"
            style={{ ['--tile' as string]: SERIES_COLORS[i % SERIES_COLORS.length] }}
          >
            <div className="kpi-label">{m.label}</div>
            <div className={`kpi-value ${metricTone(d?.tiles[m.key], m)}`}>
              {d ? formatMetric(d.tiles[m.key], m) : '…'}
            </div>
          </div>
        ))}
      </div>
      <div className="card chart-card">
        {d ? (
          <StatsChart
            data={fillSeries(d.series, d.granularity, range)}
            xKey={d.granularity}
            xLabel={xLabel}
            metrics={tileMetrics}
          />
        ) : (
          <Spinner />
        )}
      </div>
      <div className="widget-grid">
        {view.value.widgets.map((w) => (
          <WidgetTable
            key={w}
            title={WIDGETS.find((x) => x.key === w)?.label ?? w}
            dim={w}
            data={d?.widgets[w]}
            metrics={['clicks', 'uc_campaign', 'conversions']
              .map((k) => reg.get(k))
              .filter((m): m is MetricInfo => !!m)}
          />
        ))}
      </div>
      {gear && (
        <DashboardSettings
          metrics={metrics.data ?? []}
          tiles={view.value.tiles}
          widgets={view.value.widgets}
          onClose={() => setGear(false)}
          onSave={(t, w) => {
            view.set({ tiles: t, widgets: w });
            setGear(false);
          }}
        />
      )}
    </>
  );
}

function WidgetTable({
  title,
  dim,
  data,
  metrics,
}: {
  title: string;
  dim: string;
  data?: { rows: Record<string, unknown>[]; totals: Record<string, unknown> };
  metrics: MetricInfo[];
}) {
  return (
    <div className="card widget">
      <table className="table grid compact">
        <thead>
          <tr>
            <th>{title}</th>
            {metrics.map((m) => (
              <th key={m.key} className="num">
                {m.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data?.rows.map((r, i) => (
            <tr key={i}>
              <td className="ellipsis" style={{ maxWidth: 260 }}>
                {dimText(dim, r)}
              </td>
              {metrics.map((m) => (
                <td key={m.key} className="num">
                  {formatMetric(r[m.key], m)}
                </td>
              ))}
            </tr>
          ))}
          {data && !data.rows.length && (
            <tr>
              <td colSpan={metrics.length + 1} className="muted">
                No data for this period
              </td>
            </tr>
          )}
        </tbody>
        {data && data.rows.length > 0 && (
          <tfoot>
            <tr>
              <td className="totals-label">Total</td>
              {metrics.map((m) => (
                <td key={m.key} className="num">
                  {formatMetric(data.totals[m.key], m)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function DashboardSettings({
  metrics,
  tiles,
  widgets,
  onClose,
  onSave,
}: {
  metrics: MetricInfo[];
  tiles: string[];
  widgets: Widget[];
  onClose: () => void;
  onSave: (tiles: string[], widgets: Widget[]) => void;
}) {
  const [t, setT] = useState(tiles);
  const [w, setW] = useState(widgets);
  return (
    <Modal
      open
      onClose={onClose}
      title="Dashboard settings"
      width={720}
      footer={
        <>
          <Button
            onClick={() => onSave(DEFAULT_TILES, ['campaign', 'landing', 'offer', 'source', 'country'])}
          >
            Reset
          </Button>
          <span className="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!t.length} onClick={() => onSave(t, w)}>
            Apply
          </Button>
        </>
      }
    >
      <h3 className="form-section-title">Tiles and chart (up to 12)</h3>
      <div className="check-grid">
        {metrics.map((m) => (
          <Checkbox
            key={m.key}
            checked={t.includes(m.key)}
            onChange={(on) => setT(on ? (t.length < 12 ? [...t, m.key] : t) : t.filter((x) => x !== m.key))}
          >
            {m.label}
          </Checkbox>
        ))}
      </div>
      <h3 className="form-section-title">Widgets</h3>
      <div className="check-grid">
        {WIDGETS.map((x) => (
          <Checkbox
            key={x.key}
            checked={w.includes(x.key)}
            onChange={(on) => setW(on ? [...w, x.key] : w.filter((y) => y !== x.key))}
          >
            {x.label}
          </Checkbox>
        ))}
      </div>
    </Modal>
  );
}
