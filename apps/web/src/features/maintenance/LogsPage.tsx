import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { Tabs } from '../../components/controls';
import { PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { AuditLogs, Pager, SystemLogs, TrafficLogs } from './LogTabs';

type Kind = 'postbacks' | 's2s' | 'ssl';

interface SslRow {
  id: string;
  at: string;
  domain: string | null;
  event: string;
  message: string | null;
}
const SSL_EVENTS: Record<string, string> = {
  awaiting_dns: 'Awaiting DNS',
  requesting_cert: 'Requesting certificate',
  ok: 'OK',
  error: 'Error',
  suspended: 'Suspended',
  cert_renewed: 'Certificate renewed',
};

interface PostbackRow {
  id: string;
  at: string;
  ip: string | null;
  method: string;
  query: string;
  body: string | null;
  result: string;
  message: string;
  subid: string | null;
  source: string;
}

interface S2sRow {
  id: string;
  at: string;
  subid: string;
  target: string;
  url: string;
  method: string;
  attempt: number;
  http_status: number | null;
  response: string | null;
  duration_ms: number;
  error: string | null;
}

const PB_RESULTS = [
  'created',
  'updated',
  'duplicate',
  'unknown_status',
  'unknown_subid',
  'rejected_transition',
  'error',
];
const GOOD = new Set(['created', 'updated', 'duplicate']);

type Tab = 'system' | 'traffic' | Kind | 'audit';
const TABS: { key: Tab; label: string }[] = [
  { key: 'system', label: 'System' },
  { key: 'traffic', label: 'Traffic' },
  { key: 'postbacks', label: 'Postbacks' },
  { key: 's2s', label: 'S2S postbacks' },
  { key: 'ssl', label: 'SSL' },
  { key: 'audit', label: 'Audit' },
];

/** Maintenance → Logs (docs/AFT-UI-spec.md §8.11): System, Traffic, Postbacks, S2S, SSL, Audit. */
export function LogsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'system') as Tab;
  return (
    <>
      <PageHeader title="Logs" />
      <Tabs<Tab> value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} tabs={TABS} />
      {tab === 'system' ? (
        <SystemLogs />
      ) : tab === 'traffic' ? (
        <TrafficLogs />
      ) : tab === 'audit' ? (
        <AuditLogs />
      ) : (
        <RecordLogs key={tab} kind={tab} />
      )}
    </>
  );
}

/** Postbacks received, S2S postbacks sent and domain/SSL events. */
function RecordLogs({ kind }: { kind: Kind }) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [result, setResult] = useState('');
  const [page, setPage] = useState(1);
  const per = 50;

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPage(1), [kind, q, result]);

  const params = new URLSearchParams({ page: String(page), per_page: String(per) });
  if (q) params.set('search', q);
  if (result) params.set('result', result);
  const logs = useQuery({
    queryKey: ['logs', kind, params.toString()],
    queryFn: () =>
      api<{ items: (PostbackRow | S2sRow | SslRow)[]; total: number }>(
        `/maintenance/logs/${kind}?${params.toString()}`,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
  });
  const total = logs.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / per));

  return (
    <>
      <div className="toolbar" style={{ marginTop: 12 }}>
        <input
          className="input"
          style={{ width: 280 }}
          aria-label="Search logs"
          placeholder={
            kind === 'postbacks'
              ? 'Subid, query or message'
              : kind === 'ssl'
                ? 'Domain or message'
                : 'Subid, URL or target'
          }
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="input"
          style={{ width: 200 }}
          aria-label="Result filter"
          value={result}
          onChange={(e) => setResult(e.target.value)}
        >
          <option value="">All results</option>
          {kind === 'ssl' ? (
            Object.entries(SSL_EVENTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))
          ) : kind === 'postbacks' ? (
            PB_RESULTS.map((r) => (
              <option key={r} value={r}>
                {r.replace(/_/g, ' ')}
              </option>
            ))
          ) : (
            <>
              <option value="ok">Delivered</option>
              <option value="failed">Failed</option>
            </>
          )}
        </select>
        <button className="icon-btn" aria-label="Refresh logs" onClick={() => void logs.refetch()}>
          <RefreshCw size={16} className={logs.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <span className="muted small">{total} entries</span>
      </div>
      {logs.isLoading ? (
        <Spinner />
      ) : !logs.data?.items.length ? (
        <div className="empty-state">Nothing logged yet.</div>
      ) : kind === 'ssl' ? (
        <table className="table grid log-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Time</th>
              <th style={{ width: 220 }}>Domain</th>
              <th style={{ width: 180 }}>Event</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {(logs.data.items as SslRow[]).map((r) => (
              <tr key={r.id}>
                <td>{formatDateTime(r.at)}</td>
                <td>{r.domain}</td>
                <td
                  className={
                    r.event === 'ok' || r.event === 'cert_renewed'
                      ? 'text-ok'
                      : r.event === 'error' || r.event === 'suspended'
                        ? 'text-danger'
                        : ''
                  }
                >
                  {SSL_EVENTS[r.event] ?? r.event}
                </td>
                <td className="small break">{r.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : kind === 'postbacks' ? (
        <table className="table grid log-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Received</th>
              <th style={{ width: 150 }}>Result</th>
              <th style={{ width: 170 }}>Subid</th>
              <th>Request</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {(logs.data.items as PostbackRow[]).map((r) => (
              <tr key={r.id}>
                <td>{formatDateTime(r.at)}</td>
                <td className={GOOD.has(r.result) ? 'text-ok' : 'text-danger'}>
                  {r.result.replace(/_/g, ' ')}
                </td>
                <td className="mono small">{r.subid}</td>
                <td className="mono small break">
                  <span className="muted">
                    {r.source === 'import' ? 'IMPORT' : `${r.method} ${r.ip ?? ''}`}
                  </span>{' '}
                  {r.query}
                  {r.body ? <div className="muted">{r.body}</div> : null}
                </td>
                <td>{r.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table className="table grid log-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Sent</th>
              <th style={{ width: 110 }}>Status</th>
              <th style={{ width: 130 }}>Target</th>
              <th>URL</th>
              <th>Response</th>
            </tr>
          </thead>
          <tbody>
            {(logs.data.items as S2sRow[]).map((r) => {
              const ok = r.http_status !== null && r.http_status < 400;
              return (
                <tr key={r.id}>
                  <td>{formatDateTime(r.at)}</td>
                  <td className={ok ? 'text-ok' : 'text-danger'}>
                    {r.http_status ?? 'error'} <span className="muted small">#{r.attempt}</span>
                  </td>
                  <td className="small">{r.target}</td>
                  <td className="mono small break">
                    <span className="muted">{r.method}</span> {r.url}
                  </td>
                  <td className="small break">
                    {r.error ?? r.response} <span className="muted">{r.duration_ms} ms</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <Pager page={page} pages={pages} onPage={setPage} />
    </>
  );
}
