import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { api } from '../../api/client';
import { PageHeader, Spinner } from '../../components/ui';
import { bytes, duration, since } from '../../lib/format';

interface Job {
  name: string;
  label: string;
  every_s: number;
  last_run_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  last_ms: number | null;
  runs: number;
  failures: number;
  state: 'ok' | 'stale' | 'error' | 'never';
}
interface Status {
  version: string;
  node: string;
  postgres: string;
  services: Record<'api' | 'router' | 'worker' | 'redis', boolean | null>;
  totals: { clicks: number; conversions: number; clicks_today: number; conversions_today: number };
  queues: Record<string, number>;
  jobs: Job[];
  storage: {
    data_dir: string;
    disk_total: number | null;
    disk_free: number | null;
    db_size: number;
    db_connections: number;
    dirs: Record<string, { bytes: number; files: number; partial: boolean }>;
  };
  system: {
    hostname: string;
    platform: string;
    cpus: number;
    load: number[];
    cpu_busy_pct: number | null;
    cpu_steal_pct: number | null;
    mem_total: number;
    mem_available: number;
    uptime_s: number;
    api_uptime_s: number;
  };
  checked_at: string;
}

const n = (v: number) => v.toLocaleString();

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="status-card">
      <h2>{title}</h2>
      <dl className="kv">{children}</dl>
    </section>
  );
}
function Row({ k, children, tone }: { k: string; children: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className={tone ? `tone-${tone}` : undefined}>{children}</dd>
    </>
  );
}

const QUEUE_LABELS: Record<string, string> = {
  processing: 'Data processing queue (files)',
  s2s_pending: 'S2S postbacks waiting',
  postback_retries: 'Postbacks waiting for their click',
  exports: 'Report exports',
  geo_downloads: 'Geo database downloads',
  domains_due: 'Domain checks due',
};

const STATE: Record<Job['state'], { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  ok: { label: 'OK', tone: 'ok' },
  stale: { label: 'Not running', tone: 'bad' },
  error: { label: 'Failed', tone: 'bad' },
  never: { label: 'Not run yet', tone: 'warn' },
};

/** Maintenance → Status (docs/AFT-UI-spec.md §8.11). Refreshes every 10 s. */
export function StatusPage() {
  const q = useQuery({
    queryKey: ['maintenance', 'status'],
    queryFn: () => api<Status>('/maintenance/status'),
    refetchInterval: 10_000,
  });
  if (!q.data) return <Spinner />;
  const s = q.data;
  const diskUsedPct =
    s.storage.disk_total && s.storage.disk_free !== null
      ? Math.round((1 - s.storage.disk_free / s.storage.disk_total) * 100)
      : null;
  const memPct = Math.round((1 - s.system.mem_available / s.system.mem_total) * 100);
  const loadPerCpu = (s.system.load[0] ?? 0) / Math.max(1, s.system.cpus);
  const svc = (v: boolean | null, off = 'Down') =>
    v === null ? <span className="muted">Not configured</span> : v ? 'Running' : off;
  const svcTone = (v: boolean | null) => (v === null ? undefined : v ? 'ok' : 'bad');

  return (
    <>
      <PageHeader title="Status">
        <span className="muted small">Checked {since(s.checked_at)}</span>
        <button className="icon-btn" aria-label="Refresh" title="Refresh" onClick={() => void q.refetch()}>
          <RefreshCw size={17} className={q.isFetching ? 'spin' : ''} />
        </button>
      </PageHeader>
      <div className="status-grid">
        <Card title="AFT">
          <Row k="Version">{s.version}</Row>
          <Row k="Admin API" tone="ok">
            Running
          </Row>
          <Row k="Click router" tone={svcTone(s.services.router)}>
            {svc(s.services.router)}
          </Row>
          <Row k="Worker" tone={svcTone(s.services.worker)}>
            {svc(s.services.worker, 'No heartbeat')}
          </Row>
          <Row k="Redis" tone={svcTone(s.services.redis)}>
            {svc(s.services.redis)}
          </Row>
          <Row k="PostgreSQL">{s.postgres}</Row>
          <Row k="Node.js">{s.node}</Row>
        </Card>
        <Card title="Traffic">
          <Row k="Clicks today">{n(s.totals.clicks_today)}</Row>
          <Row k="Conversions today">{n(s.totals.conversions_today)}</Row>
          <Row k="Clicks stored">≈ {n(s.totals.clicks)}</Row>
          <Row k="Conversions stored">≈ {n(s.totals.conversions)}</Row>
        </Card>
        <Card title="Queues">
          {Object.entries(QUEUE_LABELS).map(([k, label]) => (
            <Row key={k} k={label} tone={k === 'processing' && (s.queues[k] ?? 0) > 20 ? 'warn' : undefined}>
              {n(s.queues[k] ?? 0)}
              {k === 'processing' && s.queues.processing_bytes
                ? ` (${bytes(s.queues.processing_bytes)})`
                : ''}
            </Row>
          ))}
        </Card>
        <Card title="Storage">
          <Row
            k="Free disk"
            tone={
              diskUsedPct !== null && diskUsedPct > 90
                ? 'bad'
                : diskUsedPct !== null && diskUsedPct > 80
                  ? 'warn'
                  : undefined
            }
          >
            {bytes(s.storage.disk_free)} of {bytes(s.storage.disk_total)}
            {diskUsedPct !== null && ` (${diskUsedPct}% used)`}
          </Row>
          <Row k="Database size">{bytes(s.storage.db_size)}</Row>
          <Row k="Database connections">{s.storage.db_connections}</Row>
          {Object.entries(s.storage.dirs).map(([k, d]) => (
            <Row key={k} k={`${k[0]!.toUpperCase()}${k.slice(1)} folder`}>
              {bytes(d.bytes)} · {n(d.files)} files{d.partial ? '+' : ''}
            </Row>
          ))}
          <Row k="Data folder">
            <code>{s.storage.data_dir}</code>
          </Row>
        </Card>
        <Card title="Server">
          <Row k="Host">{s.system.hostname}</Row>
          <Row k="System">{s.system.platform}</Row>
          <Row
            k="CPU load (1, 5, 15 min)"
            tone={loadPerCpu > 1.5 ? 'bad' : loadPerCpu > 0.9 ? 'warn' : undefined}
          >
            {s.system.load.map((l) => l.toFixed(2)).join(', ')} on {s.system.cpus} CPUs
          </Row>
          <Row k="CPU busy">{s.system.cpu_busy_pct === null ? '—' : `${s.system.cpu_busy_pct}%`}</Row>
          <Row
            k="Stolen CPU"
            tone={
              (s.system.cpu_steal_pct ?? 0) > 10
                ? 'bad'
                : (s.system.cpu_steal_pct ?? 0) > 3
                  ? 'warn'
                  : undefined
            }
          >
            {s.system.cpu_steal_pct === null ? '—' : `${s.system.cpu_steal_pct}%`}
          </Row>
          <Row k="Free RAM" tone={memPct > 90 ? 'bad' : memPct > 80 ? 'warn' : undefined}>
            {bytes(s.system.mem_available)} of {bytes(s.system.mem_total)}
          </Row>
          <Row k="Server uptime">{duration(s.system.uptime_s)}</Row>
          <Row k="AFT uptime">{duration(s.system.api_uptime_s)}</Row>
        </Card>
      </div>

      <h2 className="section-title">Background jobs</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Job</th>
            <th>Runs every</th>
            <th>Last run</th>
            <th className="num">Took</th>
            <th className="num">Runs</th>
            <th className="num">Failures</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>
          {s.jobs.map((j) => (
            <tr key={j.name}>
              <td>{j.label}</td>
              <td>{duration(j.every_s)}</td>
              <td>{since(j.last_run_at)}</td>
              <td className="num">{j.last_ms === null ? '—' : `${n(j.last_ms)} ms`}</td>
              <td className="num">{n(j.runs)}</td>
              <td className="num">{n(j.failures)}</td>
              <td>
                <span className={`tone-${STATE[j.state].tone}`}>{STATE[j.state].label}</span>
                {j.last_error && j.state === 'error' && <div className="muted small">{j.last_error}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
