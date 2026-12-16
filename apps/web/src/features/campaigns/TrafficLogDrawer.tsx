import { useQuery } from '@tanstack/react-query';
import { RefreshCw, X } from 'lucide-react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Spinner } from '../../components/ui';

interface Line {
  id: string;
  created_at: string;
  subid: string;
  lines: string[];
}

/**
 * Campaign Log: why each click went where it went. While this drawer is open the router
 * records every click's explanation (otherwise about 1% are sampled).
 */
export function TrafficLogDrawer({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const log = useQuery({
    queryKey: ['traffic-log', campaignId],
    queryFn: () =>
      api<{ items: Line[] }>(`/campaigns/${campaignId}/traffic-log?limit=100`).then((r) => r.items),
    refetchInterval: 5000,
  });
  return (
    <div className="drawer" role="dialog" aria-label="Traffic log">
      <div className="drawer-head">
        <strong>Traffic log</strong>
        <span className="muted small">Updates every 5 seconds while open</span>
        <span className="grow" />
        <button className="icon-btn" aria-label="Refresh log" onClick={() => void log.refetch()}>
          <RefreshCw size={16} className={log.isFetching ? 'spin' : ''} />
        </button>
        <button className="icon-btn" aria-label="Close log" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="drawer-body">
        {log.isLoading && <Spinner />}
        {log.error && <div className="field-error">{errorText(log.error)}</div>}
        {log.data?.length === 0 && (
          <p className="muted">
            No clicks logged yet. Open the campaign URL in another tab and they will show up here.
          </p>
        )}
        {log.data?.map((l) => (
          <div key={l.id} className="log-entry">
            <div className="muted small">
              {new Date(l.created_at).toLocaleString()} · {l.subid || 'not recorded'}
            </div>
            <pre className="mono small">{l.lines.join('\n')}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
