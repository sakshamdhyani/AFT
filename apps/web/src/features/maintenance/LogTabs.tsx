import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Button, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <button className="btn btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className="muted small">
        Page {page} of {pages}
      </span>
      <button className="btn btn-ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

function useDebounced(v: string, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v.trim()), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

// ---- System ------------------------------------------------------------------------------------

interface SystemLine {
  at: string;
  service: string;
  level: string;
  msg: string;
  extra: string | null;
}

export function SystemLogs() {
  const [service, setService] = useState('');
  const [level, setLevel] = useState('info');
  const [open, setOpen] = useState<number | null>(null);
  const params = new URLSearchParams({ limit: '500', level });
  if (service) params.set('service', service);
  const q = useQuery({
    queryKey: ['logs', 'system', params.toString()],
    queryFn: () =>
      api<{ source: string; lines: SystemLine[] }>(`/maintenance/logs/system?${params.toString()}`),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
  });
  return (
    <>
      <div className="toolbar" style={{ marginTop: 12 }}>
        <select
          className="input"
          aria-label="Service"
          value={service}
          onChange={(e) => setService(e.target.value)}
        >
          <option value="">All services</option>
          <option value="api">Admin API</option>
          <option value="router">Click router</option>
          <option value="worker">Worker</option>
        </select>
        <select className="input" aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="debug">Debug and above</option>
          <option value="info">Info and above</option>
          <option value="warn">Warnings and errors</option>
          <option value="error">Errors only</option>
        </select>
        <button className="icon-btn" aria-label="Refresh logs" onClick={() => void q.refetch()}>
          <RefreshCw size={16} className={q.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <span className="muted small">Last {q.data?.lines.length ?? 0} lines</span>
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : q.data?.source === 'none' ? (
        <div className="empty-state">
          No service logs here. On a server installed with install.sh they come from the systemd journal (
          <span className="mono">journalctl -u aft-api -u aft-router -u aft-worker</span>); in development
          they print in the terminal running <span className="mono">npm run dev</span>.
        </div>
      ) : !q.data?.lines.length ? (
        <div className="empty-state">No lines at this level.</div>
      ) : (
        <table className="table grid log-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Time</th>
              <th style={{ width: 80 }}>Service</th>
              <th style={{ width: 70 }}>Level</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {q.data.lines.map((l, i) => (
              <tr
                key={i}
                onClick={() => l.extra && setOpen(open === i ? null : i)}
                className={l.extra ? 'clickable' : ''}
              >
                <td>{formatDateTime(l.at)}</td>
                <td>{l.service}</td>
                <td
                  className={
                    l.level === 'error' || l.level === 'fatal'
                      ? 'text-danger'
                      : l.level === 'warn'
                        ? 'tone-warn'
                        : 'muted'
                  }
                >
                  {l.level}
                </td>
                <td className="small break">
                  {l.msg}
                  {l.extra && open !== i && <span className="muted"> {l.extra.slice(0, 120)}</span>}
                  {l.extra && open === i && (
                    <pre className="log-extra">{JSON.stringify(JSON.parse(l.extra), null, 2)}</pre>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---- Traffic -----------------------------------------------------------------------------------

interface TrafficRow {
  id: string;
  at: string;
  campaign_id: string | null;
  campaign: string | null;
  subid: string | null;
  lines: string[];
}

export function TrafficLogs() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [s]);
  const params = new URLSearchParams({ page: String(page), per_page: '50' });
  if (s) params.set('search', s);
  const q = useQuery({
    queryKey: ['logs', 'traffic', params.toString()],
    queryFn: () =>
      api<{ items: TrafficRow[]; total: number; watching_until: string | null }>(
        `/maintenance/logs/traffic?${params.toString()}`,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: (x) => (x.state.data?.watching_until ? 3000 : 15_000),
  });
  const watching = q.data?.watching_until ? new Date(q.data.watching_until) : null;
  const watch = async (on: boolean) => {
    try {
      await api('/maintenance/logs/traffic/watch', { method: 'POST', body: { on } });
      await qc.invalidateQueries({ queryKey: ['logs', 'traffic'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / 50));
  return (
    <>
      <p className="muted small" style={{ marginTop: 12 }}>
        How the router handled clicks: the flow, filters and redirect it chose. 1 % of clicks are logged all
        the time; turn on full logging to record every click for 10 minutes. A campaign's own Log button does
        the same for one campaign.
      </p>
      <div className="toolbar">
        <input
          className="input"
          style={{ width: 280 }}
          aria-label="Search traffic log"
          placeholder="Subid or text in the log"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {watching ? (
          <Button onClick={() => void watch(false)}>
            <EyeOff size={15} /> Stop full logging (until {watching.toLocaleTimeString()})
          </Button>
        ) : (
          <Button onClick={() => void watch(true)}>
            <Eye size={15} /> Log every click for 10 min
          </Button>
        )}
        <button className="icon-btn" aria-label="Refresh logs" onClick={() => void q.refetch()}>
          <RefreshCw size={16} className={q.isFetching ? 'spin' : ''} />
        </button>
        <span className="grow" />
        <span className="muted small">{q.data?.total ?? 0} entries</span>
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : !q.data?.items.length ? (
        <div className="empty-state">No clicks logged yet.</div>
      ) : (
        <div className="traffic-entries">
          {q.data.items.map((r) => (
            <div key={r.id} className="traffic-entry">
              <div className="traffic-entry-head">
                <span>{formatDateTime(r.at)}</span>
                <span>{r.campaign ?? (r.campaign_id ? `Campaign ${r.campaign_id}` : 'No campaign')}</span>
                {r.subid && <span className="mono muted">{r.subid}</span>}
              </div>
              <pre className="traffic-lines">{r.lines.join('\n')}</pre>
            </div>
          ))}
        </div>
      )}
      <Pager page={page} pages={pages} onPage={setPage} />
    </>
  );
}

// ---- Audit -------------------------------------------------------------------------------------

interface AuditRow {
  id: string;
  at: string;
  user_login: string | null;
  api_key_id: string | null;
  action: string;
  resource: string;
  resource_id: string | null;
  ip: string | null;
  diff: { before?: unknown; after?: unknown } | null;
}

function changedKeys(diff: AuditRow['diff']): string {
  if (!diff) return '';
  const a = (diff.after ?? {}) as Record<string, unknown>;
  const b = (diff.before ?? {}) as Record<string, unknown>;
  if (typeof a !== 'object' || typeof b !== 'object') return '';
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  );
  return keys.slice(0, 6).join(', ') + (keys.length > 6 ? '…' : '');
}

export function AuditLogs() {
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  const [resource, setResource] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setPage(1), [s, resource, action, from, to]);
  const filters = new URLSearchParams();
  if (s) filters.set('search', s);
  if (resource) filters.set('resource', resource);
  if (action) filters.set('action', action);
  if (from) filters.set('from', new Date(`${from}T00:00:00`).toISOString());
  if (to) filters.set('to', new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000).toISOString());
  const params = new URLSearchParams(filters);
  params.set('page', String(page));
  params.set('per_page', '50');
  const q = useQuery({
    queryKey: ['logs', 'audit', params.toString()],
    queryFn: () =>
      api<{ items: AuditRow[]; total: number; resources: string[]; actions: string[] }>(
        `/maintenance/logs/audit?${params.toString()}`,
      ),
    placeholderData: keepPreviousData,
  });
  const csv = new URLSearchParams(filters);
  csv.set('format', 'csv');
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / 50));
  return (
    <>
      <div className="toolbar" style={{ marginTop: 12 }}>
        <input
          className="input"
          style={{ width: 220 }}
          aria-label="Search changes"
          placeholder="Text in the changes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="input"
          aria-label="Resource"
          value={resource}
          onChange={(e) => setResource(e.target.value)}
        >
          <option value="">All resources</option>
          {q.data?.resources.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <select
          className="input"
          aria-label="Action"
          value={action}
          onChange={(e) => setAction(e.target.value)}
        >
          <option value="">All actions</option>
          {q.data?.actions.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <input
          className="input"
          type="date"
          aria-label="From"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <span className="muted">to</span>
        <input
          className="input"
          type="date"
          aria-label="To"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <a
          className="btn btn-default"
          href={`/admin/api/v1/maintenance/logs/audit?${csv.toString()}`}
          download
        >
          <Download size={15} /> CSV
        </a>
        <span className="grow" />
        <span className="muted small">{q.data?.total ?? 0} entries</span>
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : !q.data?.items.length ? (
        <div className="empty-state">Nothing matches.</div>
      ) : (
        <table className="table grid log-table">
          <thead>
            <tr>
              <th style={{ width: 170 }}>Time</th>
              <th style={{ width: 140 }}>User</th>
              <th style={{ width: 120 }}>Action</th>
              <th style={{ width: 200 }}>Resource</th>
              <th>Changes</th>
              <th style={{ width: 130 }}>IP</th>
            </tr>
          </thead>
          <tbody>
            {q.data.items.map((r) => (
              <tr
                key={r.id}
                className={r.diff ? 'clickable' : ''}
                onClick={() => r.diff && setOpen(open === r.id ? null : r.id)}
              >
                <td>{formatDateTime(r.at)}</td>
                <td>
                  {r.user_login ??
                    (r.api_key_id ? `API key #${r.api_key_id}` : <span className="muted">system</span>)}
                </td>
                <td>{r.action.replace(/_/g, ' ')}</td>
                <td>
                  {r.resource.replace(/_/g, ' ')}
                  {r.resource_id && <span className="muted"> #{r.resource_id}</span>}
                </td>
                <td className="small break">
                  {open === r.id ? (
                    <div className="audit-diff">
                      {r.diff?.before !== undefined && (
                        <div>
                          <div className="muted">Before</div>
                          <pre>{JSON.stringify(r.diff.before, null, 2)}</pre>
                        </div>
                      )}
                      {r.diff?.after !== undefined && (
                        <div>
                          <div className="muted">After</div>
                          <pre>{JSON.stringify(r.diff.after, null, 2)}</pre>
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="muted">{changedKeys(r.diff)}</span>
                  )}
                </td>
                <td className="mono small">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager page={page} pages={pages} onPage={setPage} />
    </>
  );
}
