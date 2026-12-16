import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, RefreshCw, Trash2 } from 'lucide-react';
import { api, API_BASE } from '../../api/client';
import { errorText } from '../../api/entities';
import { Button, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

interface ExportRow {
  id: string;
  name: string;
  format: 'csv' | 'xlsx' | 'html';
  status: 'queued' | 'running' | 'done' | 'failed';
  rows: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

const STATUS: Record<ExportRow['status'], string> = {
  queued: 'Waiting',
  running: 'Running…',
  done: 'Ready',
  failed: 'Failed',
};

/** Reports → Exported reports (docs/build/06 §7). */
export function ExportsPage() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['exports'],
    queryFn: () => api<{ items: ExportRow[] }>('/exports').then((r) => r.items),
    refetchInterval: (q) =>
      q.state.data?.some((x) => x.status === 'queued' || x.status === 'running') ? 2000 : 30_000,
  });
  const remove = async (x: ExportRow) => {
    if (!confirm(`Delete the export "${x.name}"?`)) return;
    try {
      await api(`/exports/${x.id}`, { method: 'DELETE' });
      void qc.invalidateQueries({ queryKey: ['exports'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <>
      <PageHeader title="Exported reports">
        <Button onClick={() => void list.refetch()}>
          <RefreshCw size={15} /> Refresh
        </Button>
      </PageHeader>
      <p className="muted">
        Exports run in the background and are kept for 7 days. Start one from a report with Export.
      </p>
      {list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <div className="empty-state">No exports yet.</div>
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th>Name</th>
              <th style={{ width: 80 }}>Format</th>
              <th style={{ width: 120 }}>Status</th>
              <th className="num" style={{ width: 100 }}>
                Rows
              </th>
              <th style={{ width: 180 }}>Requested</th>
              <th style={{ width: 180 }}>Finished</th>
              <th style={{ width: 150 }} />
            </tr>
          </thead>
          <tbody>
            {list.data.map((x) => (
              <tr key={x.id}>
                <td>{x.name}</td>
                <td className="mono small">{x.format.toUpperCase()}</td>
                <td
                  className={
                    x.status === 'failed' ? 'text-danger' : x.status === 'done' ? 'text-ok' : 'muted'
                  }
                  title={x.error ?? undefined}
                >
                  {STATUS[x.status]}
                  {x.error && <div className="small">{x.error}</div>}
                </td>
                <td className="num">{x.rows ?? ''}</td>
                <td>{formatDateTime(x.created_at)}</td>
                <td>{formatDateTime(x.finished_at)}</td>
                <td className="cell-actions wide">
                  {x.status === 'done' && (
                    <a className="btn btn-ghost" href={`${API_BASE}/exports/${x.id}/download`} download>
                      <Download size={14} /> Download
                    </a>
                  )}
                  <button
                    className="icon-btn tiny danger"
                    aria-label={`Delete ${x.name}`}
                    onClick={() => void remove(x)}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
