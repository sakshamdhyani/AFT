import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, useOptions } from '../../api/entities';
import { Modal } from '../../components/Modal';
import { MultiSelect } from '../../components/MultiSelect';
import { Button, PageHeader } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

interface Preview {
  from: string;
  to: string;
  clicks: number;
  conversions: number;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Local midnight of a yyyy-mm-dd day, as an ISO instant. */
const dayStart = (d: string, plus = 0) => {
  const t = new Date(`${d}T00:00:00`);
  t.setDate(t.getDate() + plus);
  return t.toISOString();
};

/**
 * Maintenance → Delete statistics: removes clicks and conversions of chosen campaigns for a
 * period and corrects the reports. Confirmed by typing the number of campaigns.
 */
export function DeleteStatsPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const options = useOptions('campaigns', search);
  const [names, setNames] = useState<Record<string, string>>({});
  const [ids, setIds] = useState<string[]>([]);
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [typed, setTyped] = useState('');
  const body = () => ({ campaign_ids: ids, from: dayStart(from), to: dayStart(to, 1) });

  const check = useMutation({
    mutationFn: () => api<Preview>('/maintenance/delete-stats/preview', { method: 'POST', body: body() }),
    onSuccess: (p) => {
      setTyped('');
      setPreview(p);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const run = useMutation({
    mutationFn: () =>
      api<{ clicks: number; conversions: number }>('/maintenance/delete-stats', {
        method: 'POST',
        body: { ...body(), confirm: Number(typed) },
      }),
    onSuccess: (r) => {
      setPreview(null);
      toast.success(`Deleted ${r.clicks} clicks and ${r.conversions} conversions`);
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const opts = [
    ...(options.data ?? []),
    ...ids
      .filter((id) => !options.data?.some((o) => o.id === id))
      .map((id) => ({ id, name: names[id] ?? `#${id}` })),
  ];
  const bad = !ids.length || !from || !to || to < from;

  return (
    <>
      <PageHeader title="Delete statistics" />
      <p className="muted">
        Deletes the clicks and conversions of the chosen campaigns for a period, including conversions that
        arrived in the period for older clicks. Reports are corrected right away. This cannot be undone.
      </p>
      <div className="sim-form" style={{ maxWidth: 560 }}>
        <label className="field">
          <span className="field-label">Campaigns</span>
          <MultiSelect
            ariaLabel="Campaigns"
            allLabel="Choose campaigns"
            width={420}
            options={opts}
            onSearch={setSearch}
            value={ids}
            onChange={(v) => {
              const n = { ...names };
              for (const o of options.data ?? []) n[o.id] = o.name;
              setNames(n);
              setIds(v);
            }}
          />
        </label>
        <div className="sim-row" style={{ gap: 12 }}>
          <label className="field">
            <span className="field-label">From</span>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">To (including)</span>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <div>
          <Button variant="danger" disabled={bad || check.isPending} onClick={() => check.mutate()}>
            <Trash2 size={15} /> Delete statistics…
          </Button>
        </div>
      </div>
      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title="Delete statistics"
        width={520}
        footer={
          <>
            <Button onClick={() => setPreview(null)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={Number(typed) !== ids.length || run.isPending}
              onClick={() => run.mutate()}
            >
              Delete forever
            </Button>
          </>
        }
      >
        {preview && (
          <>
            <p>
              This deletes <strong>{preview.clicks}</strong> clicks and <strong>{preview.conversions}</strong>{' '}
              conversions of {ids.length} campaign{ids.length === 1 ? '' : 's'} from{' '}
              {formatDateTime(preview.from)} to {formatDateTime(preview.to)}.
            </p>
            <p className="muted small">
              Reports are stored by hour, so the period is widened to whole hours where your time zone is not
              a whole number of hours from UTC.
            </p>
            <label className="field">
              <span className="field-label">Type the number of campaigns ({ids.length}) to confirm</span>
              <input
                className="input"
                inputMode="numeric"
                autoFocus
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </label>
          </>
        )}
      </Modal>
    </>
  );
}
