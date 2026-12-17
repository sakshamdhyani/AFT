import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Input, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { Pager } from '../maintenance/LogTabs';
import { WINDOW_LABELS, type RuleWindow } from './CampaignAdsetRules';

interface Action {
  id: string;
  created_at: string;
  campaign_id: string | null;
  campaign_name: string;
  adset_id: string;
  adset_name: string;
  time_window: RuleWindow;
  spend: number;
  spend_base: number;
  base_currency: string | null;
  leads: number;
  cpl: number | null;
  cpl_limit: number | null;
  cost_limit: number | null;
  currency: string | null;
  status: 'paused' | 'failed' | 'resumed';
  error: string | null;
  alert_status: 'pending' | 'sent' | 'failed' | 'off';
  alert_error: string | null;
  user_login: string | null;
}

const LIMIT = 50;
const STATUS: Record<Action['status'], { label: string; cls: string }> = {
  paused: { label: 'Paused', cls: 'text-success' },
  failed: { label: 'Could not pause', cls: 'text-danger' },
  resumed: { label: 'Turned on', cls: 'muted' },
};
const ALERT: Record<Action['alert_status'], string> = {
  pending: 'Waiting',
  sent: 'Sent',
  failed: 'Failed',
  off: '–',
};
const n2 = (v: number | null) => (v == null ? '–' : v.toFixed(2));

/** Maintenance → Ad set rule actions: what the rules paused, failed to pause, and who turned ad sets back on. */
export function RuleActionsPage() {
  const [params, setParams] = useSearchParams();
  const campaignId = params.get('campaign_id') ?? '';
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPage(1), [status, q, campaignId]);

  const qs = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (campaignId) qs.set('campaign_id', campaignId);
  if (status) qs.set('status', status);
  if (q) qs.set('q', q);
  const list = useQuery({
    queryKey: ['adset-rule-actions', qs.toString()],
    queryFn: () => api<{ total: number; rows: Action[] }>(`/adset-rule-actions?${qs.toString()}`),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const rows = list.data?.rows ?? [];

  return (
    <div className="page">
      <PageHeader title="Ad set rule actions" />
      <p className="muted">
        Ad sets paused by campaign rules, pauses that failed, and ad sets an admin turned back on from AFT.
        Rules are set in each campaign's <strong>Ad set rules</strong> tab; the interval and Telegram bot are
        in <Link to="/settings/rules">Settings → Rules and alerts</Link>.
      </p>
      <div className="toolbar" style={{ marginTop: 12 }}>
        <select
          className="input"
          aria-label="Result"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All results</option>
          <option value="paused">Paused</option>
          <option value="failed">Could not pause</option>
          <option value="resumed">Turned on</option>
        </select>
        <Input
          aria-label="Search ad sets"
          placeholder="Ad set name or ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {campaignId && (
          <button
            className="link small"
            onClick={() => {
              params.delete('campaign_id');
              setParams(params);
            }}
          >
            Show all campaigns
          </button>
        )}
        <button className="icon-btn" aria-label="Refresh" onClick={() => void list.refetch()}>
          <RefreshCw size={16} className={list.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <span className="muted small">{list.data?.total ?? 0} actions</span>
      </div>
      {list.isError ? (
        <p className="text-danger">{errorText(list.error)}</p>
      ) : list.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <div className="empty-state">No actions yet.</div>
      ) : (
        <table className="table grid log-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Time</th>
              <th>Campaign</th>
              <th>Ad set</th>
              <th>Result</th>
              <th className="num">Spend</th>
              <th className="num">Leads</th>
              <th className="num">CPL</th>
              <th>Limits (CPL / cost)</th>
              <th>Window</th>
              <th>Telegram</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>{formatDateTime(a.created_at)}</td>
                <td>
                  {a.campaign_id ? (
                    <Link to={`/campaigns/${a.campaign_id}/adset_rules`}>{a.campaign_name}</Link>
                  ) : (
                    '–'
                  )}
                </td>
                <td>
                  {a.adset_name || a.adset_id}
                  <div className="muted mono small">{a.adset_id}</div>
                </td>
                <td className={STATUS[a.status].cls}>
                  {STATUS[a.status].label}
                  {a.status === 'resumed' && a.user_login && (
                    <span className="muted"> by {a.user_login}</span>
                  )}
                  {a.error && <div className="small break">{a.error}</div>}
                </td>
                <td className="num">
                  {n2(a.spend_base)} {a.base_currency ?? a.currency ?? ''}
                  {a.currency && a.base_currency && a.currency !== a.base_currency && (
                    <div className="muted small">
                      {a.spend.toLocaleString('en-US', { maximumFractionDigits: 2 })} {a.currency}
                    </div>
                  )}
                </td>
                <td className="num">{a.leads}</td>
                <td className="num">{a.cpl == null ? (a.status === 'resumed' ? '–' : '∞') : n2(a.cpl)}</td>
                <td>
                  {n2(a.cpl_limit)} / {n2(a.cost_limit)}
                </td>
                <td>{WINDOW_LABELS[a.time_window] ?? a.time_window}</td>
                <td className={a.alert_status === 'failed' ? 'text-danger' : ''} title={a.alert_error ?? ''}>
                  {ALERT[a.alert_status]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager page={page} pages={Math.ceil((list.data?.total ?? 0) / LIMIT)} onPage={setPage} />
    </div>
  );
}
