import { useInfiniteQuery } from '@tanstack/react-query';
import { Columns3, Download, Filter, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { api } from '../../api/client';
import { errorText, useOptions } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Checkbox } from '../../components/controls';
import { Combobox } from '../../components/Combobox';
import { DateRangePicker } from '../../components/DateRangePicker';
import { Modal } from '../../components/Modal';
import { Button, Input, PageHeader, Select, Spinner } from '../../components/ui';
import { download, formatDateTime, formatMetric, toCsv } from '../../grid/format';
import { countryName } from '../../lib/countries';
import { resolveRange, type RangeState } from '../../lib/dates';
import { useSavedView } from '../../lib/useSavedView';
import { useStatusOptions } from '../settings/statuses';
import { DIM_OP_LABELS, useDimensions, type DimFilter, type DimOp } from './reportApi';

type Row = Record<string, unknown>;
interface Col {
  key: string;
  label: string;
  render?: (r: Row) => React.ReactNode;
  text?: (r: Row) => string;
  num?: boolean;
}

const money = { format: 'money' as const, decimals: 2 };
const yesNo = (v: unknown) => (v ? 'Yes' : 'No');
const subIdCols: Col[] = Array.from({ length: 10 }, (_, i) => ({
  key: `sub_id_${i + 1}`,
  label: `Sub ID ${i + 1}`,
  text: (r) => ((r.sub_ids as string[] | null) ?? [])[i] ?? '',
}));
const flag = (r: Row) => {
  const c = String(r.country ?? '').trim();
  return c ? `${c} · ${countryName(c)}` : '';
};

const CLICK_COLS: Col[] = [
  { key: 'subid', label: 'Subid', render: (r) => <span className="mono small">{String(r.subid)}</span> },
  { key: 'created_at', label: 'Date and time', text: (r) => formatDateTime(r.created_at) },
  { key: 'ip', label: 'IP' },
  { key: 'country', label: 'Country', text: flag },
  { key: 'region', label: 'State/region' },
  { key: 'city', label: 'City' },
  { key: 'campaign', label: 'Campaign' },
  { key: 'flow', label: 'Flow' },
  { key: 'landing', label: 'Landing page' },
  { key: 'offer', label: 'Offer' },
  { key: 'source', label: 'Source' },
  { key: 'affiliate_network', label: 'Affiliate network' },
  {
    key: 'user_agent',
    label: 'User agent',
    render: (r) => <span className="small break">{String(r.user_agent ?? '')}</span>,
  },
  { key: 'device_type', label: 'Device' },
  { key: 'device_brand', label: 'Brand' },
  { key: 'device_model', label: 'Model' },
  { key: 'os', label: 'OS', text: (r) => [r.os, r.os_version].filter(Boolean).join(' ') },
  { key: 'browser', label: 'Browser', text: (r) => [r.browser, r.browser_version].filter(Boolean).join(' ') },
  { key: 'language', label: 'Language' },
  { key: 'geo_source', label: 'Location from' },
  { key: 'isp', label: 'ISP' },
  { key: 'isp_source', label: 'ISP from' },
  { key: 'asn', label: 'ASN', text: (r) => (r.asn ? `AS${String(r.asn)}` : '') },
  { key: 'asn_source', label: 'ASN from' },
  { key: 'is_proxy', label: 'VPN/proxy', text: (r) => yesNo(r.is_proxy) },
  { key: 'operator', label: 'Operator' },
  { key: 'operator_source', label: 'Operator from' },
  { key: 'connection_type', label: 'Connection' },
  {
    key: 'referrer',
    label: 'Referrer',
    render: (r) => <span className="small break">{String(r.referrer ?? '')}</span>,
  },
  { key: 'keyword', label: 'Keyword' },
  { key: 'external_id', label: 'External ID' },
  { key: 'creative_id', label: 'Creative ID' },
  { key: 'ad_campaign_id', label: 'Ad campaign ID' },
  ...subIdCols,
  {
    key: 'is_bot',
    label: 'Is bot',
    text: (r) => {
      if (!r.is_bot) return 'No';
      const why = (r.bot_reason === 'ip_file' && r.bot_source) || r.bot_reason;
      return why ? `Yes (${String(why)})` : 'Yes';
    },
  },
  { key: 'is_unique_campaign', label: 'Unique', text: (r) => yesNo(r.is_unique_campaign) },
  { key: 'lp_clicked_at', label: 'LP click', text: (r) => formatDateTime(r.lp_clicked_at) },
  { key: 'cost', label: 'Cost', num: true, text: (r) => formatMetric(r.cost, { ...money, decimals: 4 }) },
];
const CLICK_DEFAULT = [
  'subid',
  'created_at',
  'ip',
  'country',
  'city',
  'campaign',
  'landing',
  'offer',
  'source',
  'device_type',
  'os',
  'browser',
  'geo_source',
  'isp',
  'isp_source',
  'asn',
  'asn_source',
  'operator',
  'operator_source',
  'is_proxy',
  'is_bot',
];

const STATUS_CLASS: Record<string, string> = {
  confirmed: 'st-sale',
  hold: 'st-lead',
  rejected: 'st-rejected',
  trash: 'st-rejected',
};
const CONV_COLS: Col[] = [
  { key: 'id', label: 'Event id' },
  { key: 'subid', label: 'Subid', render: (r) => <span className="mono small">{String(r.subid)}</span> },
  { key: 'tid', label: 'TID' },
  { key: 'created_at', label: 'Date and time', text: (r) => formatDateTime(r.created_at) },
  { key: 'click_created_at', label: 'Click time', text: (r) => formatDateTime(r.click_created_at) },
  { key: 'campaign', label: 'Campaign' },
  { key: 'landing', label: 'Landing page' },
  { key: 'offer', label: 'Offer' },
  { key: 'source', label: 'Source' },
  { key: 'affiliate_network', label: 'Affiliate network' },
  {
    key: 'revenue',
    label: 'Revenue',
    num: true,
    text: (r) => (r.revenue === undefined ? '—' : formatMetric(r.revenue, money)),
    render: (r) =>
      r.revenue === undefined ? '—' : <span className="pos">{formatMetric(r.revenue, money)}</span>,
  },
  {
    key: 'revenue_original',
    label: 'Original payout',
    num: true,
    text: (r) =>
      r.revenue_original == null ? '' : `${Number(r.revenue_original)} ${String(r.currency_original ?? '')}`,
  },
  {
    key: 'status_name',
    label: 'Conversion status',
    text: (r) => String(r.status_name ?? r.type_key),
    render: (r) => (
      <span className={`status-pill ${STATUS_CLASS[String(r.revenue_bucket)] ?? ''}`}>
        {String(r.status_name ?? r.type_key)}
      </span>
    ),
  },
  { key: 'original_status', label: 'Status sent' },
  { key: 'origin', label: 'Origin', text: (r) => (r.origin === 'import' ? 'Import' : 'Postback') },
  { key: 'country', label: 'Country', text: flag },
  { key: 'ip', label: 'IP' },
  { key: 'city', label: 'City' },
  { key: 'os', label: 'OS' },
  { key: 'browser', label: 'Browser' },
  { key: 'device_type', label: 'Device' },
  { key: 'isp', label: 'ISP' },
  { key: 'external_id', label: 'External ID' },
  { key: 'keyword', label: 'Keyword' },
  ...subIdCols,
];
const CONV_DEFAULT = [
  'id',
  'subid',
  'campaign',
  'landing',
  'offer',
  'source',
  'created_at',
  'revenue',
  'status_name',
];

export function ClicksLogPage() {
  return (
    <LogPage
      kind="clicks"
      title="Clicks log"
      endpoint="/reports/clicks-log"
      cols={CLICK_COLS}
      defaults={CLICK_DEFAULT}
    />
  );
}
export function ConversionsLogPage() {
  return (
    <LogPage
      kind="conversions"
      title="Conversions log"
      endpoint="/reports/conversions-log"
      cols={CONV_COLS}
      defaults={CONV_DEFAULT}
    />
  );
}

const PER_PAGE = 100;

function LogPage({
  kind,
  title,
  endpoint,
  cols,
  defaults,
}: {
  kind: 'clicks' | 'conversions';
  title: string;
  endpoint: string;
  cols: Col[];
  defaults: string[];
}) {
  const me = useCurrentUser();
  const tz = me.user.timezone;
  const view = useSavedView(`log-${kind}`, { columns: defaults, range: { preset: 'today' } as RangeState });
  const [campaign, setCampaign] = useState<string | null>(null);
  const [campSearch, setCampSearch] = useState('');
  const campaigns = useOptions('campaigns', campSearch);
  // Global search opens a click with navigate('/reports/clicks', { state: { search } }).
  const incoming = (useLocation().state as { search?: string } | null)?.search ?? '';
  const [search, setSearch] = useState(incoming);
  const [q, setQ] = useState(incoming);
  const [rangeOverride, setRangeOverride] = useState<RangeState | null>(
    incoming ? { preset: 'all_time' } : null,
  );
  const range = rangeOverride ?? view.value.range;
  const [status, setStatus] = useState('');
  const [filters, setFilters] = useState<DimFilter[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);
  const types = useStatusOptions().data;

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const r = resolveRange(range, tz) ?? {
    from: '2000-01-01',
    to: resolveRange({ preset: 'today' }, tz)!.to,
  };
  const active = filters.filter((f) => f.op === 'is_empty' || f.op === 'is_not_empty' || f.value);
  const body = {
    range: { ...r, tz },
    campaign_id: campaign,
    search: q || undefined,
    filters: active,
    per_page: PER_PAGE,
    ...(kind === 'conversions' && status ? { status } : {}),
  };
  const data = useInfiniteQuery({
    queryKey: ['log', kind, body],
    queryFn: ({ pageParam }) =>
      api<{ items: Row[]; next: { at: string; key: string } | null }>(endpoint, {
        method: 'POST',
        body: { ...body, cursor: pageParam },
      }),
    initialPageParam: null as { at: string; key: string } | null,
    getNextPageParam: (last) => last.next,
  });
  const rows = data.data?.pages.flatMap((p) => p.items) ?? [];
  const shown = view.value.columns.map((k) => cols.find((c) => c.key === k)).filter((c): c is Col => !!c);
  const text = (c: Col, row: Row) => (c.text ? c.text(row) : String(row[c.key] ?? ''));

  return (
    <>
      <PageHeader title={title} />
      <div className="toolbar">
        <div style={{ width: 220 }}>
          <Combobox
            ariaLabel="Campaign"
            placeholder="All campaigns"
            value={campaign}
            options={campaigns.data ?? []}
            onChange={(id) => setCampaign(id)}
            onSearch={setCampSearch}
          />
        </div>
        <Input
          aria-label="Search subid"
          placeholder="Search subid"
          style={{ width: 200 }}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {kind === 'conversions' && types && (
          <Select
            aria-label="Status"
            value={status}
            style={{ width: 150 }}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {types.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </Select>
        )}
        <Button onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
          <Filter size={15} /> Filters {active.length ? <span className="badge">{active.length}</span> : null}
        </Button>
        <DateRangePicker
          value={range}
          onChange={(v) => {
            setRangeOverride(null);
            view.set({ range: v });
          }}
          tz={tz}
        />
        <button className="icon-btn" aria-label="Refresh" onClick={() => void data.refetch()}>
          <RefreshCw size={16} className={data.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <button className="icon-btn" aria-label="Columns" onClick={() => setColsOpen(true)}>
          <Columns3 size={18} />
        </button>
      </div>
      {showFilters && <LogFilters value={filters} onChange={setFilters} />}
      {data.isError && <div className="form-error">{errorText(data.error)}</div>}
      <div className="grid-wrap" tabIndex={0} role="region" aria-label="Table">
        <table className="table grid log-grid">
          <thead>
            <tr>
              {shown.map((c) => (
                <th key={c.key} className={c.num ? 'num' : ''}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${String(row.subid)}-${String(row.id ?? i)}`}>
                {shown.map((c) => (
                  <td key={c.key} className={c.num ? 'num' : ''}>
                    {c.render ? c.render(row) : text(c, row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {data.isLoading && <Spinner />}
        {!data.isLoading && !rows.length && (
          <div className="grid-empty">Nothing for this period and filters.</div>
        )}
      </div>
      <div className="grid-footer">
        <span className="muted small">{rows.length} shown, newest first</span>
        {data.hasNextPage && (
          <Button
            variant="ghost"
            disabled={data.isFetchingNextPage}
            onClick={() => void data.fetchNextPage()}
          >
            {data.isFetchingNextPage ? 'Loading…' : `Load ${PER_PAGE} more`}
          </Button>
        )}
        <span className="grow" />
        <Button
          variant="ghost"
          disabled={!rows.length}
          onClick={() =>
            download(
              `${kind}-log.csv`,
              toCsv(
                shown.map((c) => c.label),
                rows.map((row) => shown.map((c) => text(c, row))),
              ),
            )
          }
        >
          <Download size={15} /> Export CSV
        </Button>
      </div>
      {colsOpen && (
        <ColumnsDialog
          cols={cols}
          value={view.value.columns}
          defaults={defaults}
          onClose={() => setColsOpen(false)}
          onSave={(v) => {
            view.set({ columns: v });
            setColsOpen(false);
          }}
        />
      )}
    </>
  );
}

function LogFilters({ value, onChange }: { value: DimFilter[]; onChange: (v: DimFilter[]) => void }) {
  const dims = (useDimensions().data ?? []).filter((d) => !d.time);
  const ops = (Object.keys(DIM_OP_LABELS) as DimOp[]).filter((o) => o !== 'in' && o !== 'not_in');
  return (
    <div className="filter-bar column">
      {value.map((f, i) => (
        <div key={i} className="filter-line">
          <Select
            aria-label="Filter field"
            value={f.field}
            style={{ width: 180 }}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))}
          >
            {dims.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Operator"
            value={f.op}
            style={{ width: 170 }}
            onChange={(e) =>
              onChange(value.map((x, j) => (j === i ? { ...x, op: e.target.value as DimOp } : x)))
            }
          >
            {ops.map((o) => (
              <option key={o} value={o}>
                {DIM_OP_LABELS[o]}
              </option>
            ))}
          </Select>
          {f.op !== 'is_empty' && f.op !== 'is_not_empty' && (
            <Input
              aria-label="Filter value"
              style={{ width: 220 }}
              value={String(f.value ?? '')}
              onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            />
          )}
          <button
            type="button"
            className="icon-btn tiny"
            aria-label="Remove filter"
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <div>
        <Button
          variant="ghost"
          onClick={() => onChange([...value, { field: 'country', op: 'equals', value: '' }])}
        >
          <Plus size={14} /> Add filter
        </Button>
      </div>
    </div>
  );
}

function ColumnsDialog({
  cols,
  value,
  defaults,
  onClose,
  onSave,
}: {
  cols: Col[];
  value: string[];
  defaults: string[];
  onClose: () => void;
  onSave: (v: string[]) => void;
}) {
  const [v, setV] = useState(value);
  return (
    <Modal
      open
      onClose={onClose}
      title="Columns"
      width={720}
      footer={
        <>
          <Button onClick={() => setV(defaults)}>Reset</Button>
          <span className="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!v.length}
            onClick={() => onSave(cols.map((c) => c.key).filter((k) => v.includes(k)))}
          >
            Apply
          </Button>
        </>
      }
    >
      <div className="check-grid">
        {cols.map((c) => (
          <Checkbox
            key={c.key}
            checked={v.includes(c.key)}
            onChange={(on) => setV(on ? [...v, c.key] : v.filter((x) => x !== c.key))}
          >
            {c.label}
          </Checkbox>
        ))}
      </div>
    </Modal>
  );
}
