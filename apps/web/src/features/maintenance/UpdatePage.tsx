import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Button, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

interface UpdateState {
  current: string;
  latest: {
    version: string;
    name: string;
    notes: string;
    url: string;
    published_at: string | null;
    checked_at: string;
  } | null;
  update_available: boolean;
  check_enabled: boolean;
  check_error: string | null;
  repo: string;
  can_update: boolean;
  pending: boolean;
  status: {
    state: 'running' | 'ok' | 'failed' | 'rolled_back';
    from?: string;
    to?: string;
    started_at?: string;
    finished_at?: string;
    message?: string;
    log?: string[];
  } | null;
}

const STATE_LABEL = { running: 'Running', ok: 'Done', failed: 'Failed', rolled_back: 'Rolled back' };

/** Maintenance → Update AFT (docs/build/09 §4): current vs latest release, changelog, one-click update. */
export function UpdatePage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['update'],
    queryFn: () => api<UpdateState>('/maintenance/update'),
    // While an update runs the api restarts; keep polling and ride over the gap.
    refetchInterval: (x) =>
      x.state.data?.pending || x.state.data?.status?.state === 'running' ? 3000 : false,
    retry: true,
  });
  const check = useMutation({
    mutationFn: () => api<UpdateState>('/maintenance/update/check', { method: 'POST' }),
    onSuccess: (d) => qc.setQueryData(['update'], d),
    onError: (e) => toast.error(errorText(e)),
  });
  const update = useMutation({
    mutationFn: (version: string) =>
      api<UpdateState>('/maintenance/update', { method: 'POST', body: { version } }),
    onSuccess: (d) => {
      qc.setQueryData(['update'], d);
      toast.success('Update started');
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const d = q.data;
  const busy = !!d && (d.pending || d.status?.state === 'running');

  return (
    <>
      <PageHeader title="Update AFT" />
      {q.isLoading || !d ? (
        <Spinner />
      ) : (
        <>
          <div
            className="status-grid"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}
          >
            <div className="status-card">
              <div className="muted small">Installed</div>
              <div className="update-version">{d.current}</div>
            </div>
            <div className="status-card">
              <div className="muted small">Latest release</div>
              <div className={`update-version ${d.update_available ? 'tone-warn' : ''}`}>
                {d.latest?.version ?? '—'}
              </div>
              <div className="muted small">
                {d.latest ? `Checked ${formatDateTime(d.latest.checked_at)}` : 'Not checked yet'}
                {!d.check_enabled && ' · daily check is off (UPDATE_CHECK=false)'}
              </div>
              {d.check_error && <div className="text-danger small">Last check failed: {d.check_error}</div>}
            </div>
          </div>
          <div className="toolbar" style={{ marginTop: 14 }}>
            <Button disabled={check.isPending} onClick={() => check.mutate()}>
              <RefreshCw size={15} className={check.isPending ? 'spin' : ''} /> Check now
            </Button>
            {d.update_available && d.latest && (
              <Button
                variant="primary"
                disabled={!d.can_update || busy || update.isPending}
                onClick={() => {
                  if (
                    confirm(
                      `Update AFT from ${d.current} to ${d.latest!.version}? A backup is taken first. AFT restarts and goes back to ${d.current} by itself if the new version does not start within 2 minutes.`,
                    )
                  )
                    update.mutate(d.latest!.version);
                }}
              >
                <Download size={15} /> Update to {d.latest.version}
              </Button>
            )}
            {!d.update_available && d.latest && <span className="muted">AFT is up to date.</span>}
          </div>
          {d.update_available && !d.can_update && (
            <p className="muted small">
              This copy of AFT was not installed with install.sh, so it cannot update itself from here. On a
              server run <code>sudo aft update</code>; in a source checkout pull the new version.
            </p>
          )}
          {(busy || d.status) && (
            <section className="update-run">
              <h3>
                {d.pending && !d.status?.state
                  ? 'Update requested…'
                  : `Last update: ${STATE_LABEL[d.status!.state]}`}
                {d.status?.to && (
                  <span className="muted">
                    {' '}
                    · {d.status.from} → {d.status.to}
                  </span>
                )}
              </h3>
              {d.status?.message && (
                <p
                  className={
                    d.status.state === 'failed' || d.status.state === 'rolled_back' ? 'text-danger' : ''
                  }
                >
                  {d.status.message}
                </p>
              )}
              {d.status?.log && <pre className="traffic-lines">{d.status.log.join('\n')}</pre>}
            </section>
          )}
          {d.latest?.notes && (
            <section className="update-notes">
              <h3>
                What’s new in {d.latest.name}{' '}
                <a className="small" href={d.latest.url} target="_blank" rel="noreferrer">
                  on GitHub
                </a>
              </h3>
              <pre>{d.latest.notes}</pre>
            </section>
          )}
        </>
      )}
    </>
  );
}
