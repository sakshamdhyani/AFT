import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Tabs } from '../../components/controls';
import { Button, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

type Section =
  'campaigns' | 'flows' | 'landings' | 'offers' | 'traffic_sources' | 'affiliate_networks' | 'domains';
const SECTIONS: { key: Section; label: string }[] = [
  { key: 'campaigns', label: 'Campaigns' },
  { key: 'flows', label: 'Flows' },
  { key: 'landings', label: 'Landing pages' },
  { key: 'offers', label: 'Offers' },
  { key: 'traffic_sources', label: 'Traffic sources' },
  { key: 'affiliate_networks', label: 'Affiliate networks' },
  { key: 'domains', label: 'Domains' },
];

interface ArchiveResponse {
  items: { id: string; name: string; deleted_at: string; parent?: string | null }[];
  counts: Record<Section, number>;
  retention_days: number;
}

/** Maintenance → Archive: deleted items, restore or delete forever (admin only). */
export function ArchivePage() {
  const [section, setSection] = useState<Section>('offers');
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['archive', section],
    queryFn: () => api<ArchiveResponse>(`/maintenance/archive?section=${section}`),
  });
  const done = (msg: string) => () => {
    toast.success(msg);
    void qc.invalidateQueries({ queryKey: ['archive'] });
    void qc.invalidateQueries({ queryKey: [sectionToEntity(section)] });
  };
  const fail = (e: unknown) => toast.error(errorText(e));
  const restore = useMutation({
    mutationFn: (id: string) => api(`/maintenance/archive/${section}/${id}/restore`, { method: 'POST' }),
    onSuccess: done('Restored'),
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/maintenance/archive/${section}/${id}`, { method: 'DELETE' }),
    onSuccess: done('Deleted forever'),
    onError: fail,
  });
  const all = useMutation({
    mutationFn: (what: 'restore-all' | 'purge') =>
      api(`/maintenance/archive/${what}`, { method: 'POST', body: { section } }),
    onSuccess: (_d, what) => done(what === 'purge' ? 'Archive emptied' : 'All restored')(),
    onError: fail,
  });
  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader title="Archive" />
      <p className="muted">
        Deleted items stay here for {list.data?.retention_days ?? 60} days (Settings → System), then go for
        good. Their statistics are kept either way.
      </p>
      <Tabs
        value={section}
        onChange={setSection}
        tabs={SECTIONS.map((s) => ({
          key: s.key,
          label: s.label,
          badge: list.data?.counts[s.key] ? <span className="badge">{list.data.counts[s.key]}</span> : null,
        }))}
      />
      <div className="toolbar" style={{ marginTop: 14 }}>
        <Button disabled={!items.length || all.isPending} onClick={() => all.mutate('restore-all')}>
          <RotateCcw size={15} /> Restore all
        </Button>
        <Button
          variant="danger"
          disabled={!items.length || all.isPending}
          onClick={() => {
            if (confirm(`Delete all ${items.length} archived item(s) forever? This cannot be undone.`))
              all.mutate('purge');
          }}
        >
          <Trash2 size={15} /> Empty archive
        </Button>
      </div>
      {list.isLoading ? (
        <Spinner />
      ) : !items.length ? (
        <div className="empty-state">The archive is empty.</div>
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th style={{ width: 80 }}>ID</th>
              <th>Name</th>
              <th style={{ width: 200 }}>Deleted</th>
              <th style={{ width: 230 }} />
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id}>
                <td className="muted">{x.id}</td>
                <td>
                  {x.name}
                  {x.parent && <span className="muted"> · {x.parent}</span>}
                </td>
                <td>{formatDateTime(x.deleted_at)}</td>
                <td className="cell-actions wide">
                  <Button variant="ghost" onClick={() => restore.mutate(x.id)}>
                    <RotateCcw size={14} /> Restore
                  </Button>
                  <Button
                    variant="ghost"
                    className="text-danger"
                    onClick={() => {
                      if (confirm(`Delete "${x.name}" forever? This cannot be undone.`)) remove.mutate(x.id);
                    }}
                  >
                    <Trash2 size={14} /> Delete forever
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function sectionToEntity(s: Section): string {
  return s === 'traffic_sources'
    ? 'traffic-sources'
    : s === 'affiliate_networks'
      ? 'affiliate-networks'
      : s === 'flows'
        ? 'flows'
        : s;
}
