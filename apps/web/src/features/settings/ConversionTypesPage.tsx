import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { Checkbox, Segmented } from '../../components/controls';
import { Modal } from '../../components/Modal';
import { TagInput } from '../../components/TagInput';
import { Button, Field, Input, PageHeader, Select, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

export interface ConversionType {
  id: string;
  key: string;
  name: string;
  is_builtin: boolean;
  match_values: string[];
  in_conversions: boolean;
  in_revenue: boolean;
  revenue_bucket: string;
  send_s2s: boolean;
  cap_capacity: 'increase' | 'decrease' | 'none';
  next_types: string[];
  state: 'active' | 'disabled';
  conversions: number;
}

const BUCKETS: [string, string][] = [
  ['confirmed', 'Confirmed'],
  ['hold', 'Hold'],
  ['rejected', 'Rejected'],
  ['trash', 'Trash'],
  ['registration', 'Registration'],
  ['deposit', 'Deposit'],
  ['custom', 'Own column'],
];

export const useConversionTypes = () =>
  useQuery({
    queryKey: ['conversion-types'],
    queryFn: () => api<{ items: ConversionType[] }>('/conversion-types').then((r) => r.items),
  });

/** Settings → Conversion types (docs/build/05 §5a). */
export function ConversionTypesPage() {
  const types = useConversionTypes();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<ConversionType | 'new' | null>(null);

  const remove = async (t: ConversionType) => {
    if (!confirm(`Delete the "${t.name}" status?`)) return;
    try {
      await api(`/conversion-types/${t.id}`, { method: 'DELETE' });
      toast.success('Status deleted');
      void qc.invalidateQueries({ queryKey: ['conversion-types'] });
      void qc.invalidateQueries({ queryKey: ['metrics'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <>
      <PageHeader title="Conversion types">
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={15} /> Add new
        </Button>
      </PageHeader>
      <p className="muted">
        A postback&rsquo;s <code>status</code> is matched against each type&rsquo;s parameter values. Every
        type adds its own conversions and revenue columns to grids and reports.
      </p>
      {types.isLoading ? (
        <Spinner />
      ) : (
        <table className="table grid ct-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Key</th>
              <th>Parameter values</th>
              <th>In conv.</th>
              <th>In revenue</th>
              <th>Revenue column</th>
              <th>S2S</th>
              <th>Offer cap</th>
              <th className="num">Conversions</th>
              <th style={{ width: 80 }} />
            </tr>
          </thead>
          <tbody>
            {types.data?.map((t) => (
              <tr key={t.id} className={t.state === 'disabled' ? 'row-disabled' : ''}>
                <td>
                  <button className="link" onClick={() => setEditing(t)}>
                    {t.name}
                  </button>{' '}
                  {!t.is_builtin && <span className="badge">Custom</span>}
                </td>
                <td className="mono small">{t.key}</td>
                <td>
                  <div className="chip-row">
                    {t.match_values.map((v) => (
                      <span key={v} className="chip">
                        {v}
                      </span>
                    ))}
                  </div>
                </td>
                <td>{t.in_conversions ? 'Yes' : 'No'}</td>
                <td>{t.in_revenue ? 'Yes' : 'No'}</td>
                <td>{BUCKETS.find((b) => b[0] === t.revenue_bucket)?.[1] ?? t.revenue_bucket}</td>
                <td>{t.send_s2s ? 'Yes' : 'No'}</td>
                <td>
                  {t.cap_capacity === 'none' ? '—' : t.cap_capacity === 'increase' ? 'Raises' : 'Lowers'}
                </td>
                <td className="num">{t.conversions}</td>
                <td className="cell-actions">
                  <button
                    className="icon-btn tiny"
                    aria-label={`Edit ${t.name}`}
                    onClick={() => setEditing(t)}
                  >
                    <Pencil size={14} />
                  </button>
                  {!t.is_builtin && (
                    <button
                      className="icon-btn tiny danger"
                      aria-label={`Delete ${t.name}`}
                      onClick={() => void remove(t)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <TypeEditor
          type={editing === 'new' ? null : editing}
          all={types.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function TypeEditor({
  type,
  all,
  onClose,
}: {
  type: ConversionType | null;
  all: ConversionType[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [f, setF] = useState(() => ({
    name: type?.name ?? '',
    key: type?.key ?? '',
    match_values: type?.match_values ?? [],
    in_conversions: type?.in_conversions ?? true,
    in_revenue: type?.in_revenue ?? true,
    revenue_bucket: type?.revenue_bucket ?? 'custom',
    send_s2s: type?.send_s2s ?? false,
    cap_capacity: type?.cap_capacity ?? 'none',
    next_types: type?.next_types ?? [],
    state: type?.state ?? 'active',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const builtin = !!type?.is_builtin;

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      if (type) await api(`/conversion-types/${type.id}`, { method: 'PATCH', body: f });
      else await api('/conversion-types', { method: 'POST', body: f });
      toast.success(type ? 'Status saved' : 'Status created');
      void qc.invalidateQueries({ queryKey: ['conversion-types'] });
      void qc.invalidateQueries({ queryKey: ['metrics'] });
      onClose();
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={type ? `Edit status: ${type.name}` : 'New conversion status'}
      width={640}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : type ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field
          label="Name"
          error={errors.name}
          hint={builtin ? 'Built-in names cannot change' : 'Shown in grids, e.g. FTD'}
        >
          <Input
            value={f.name}
            disabled={builtin}
            onChange={(e) => set('name', e.target.value)}
            autoFocus={!type}
          />
        </Field>
        <Field label="Key" error={errors.key} hint="Used in URLs and as {status}; fixed after creation">
          <Input
            value={f.key}
            disabled={!!type}
            placeholder="e.g. ftd"
            onChange={(e) => set('key', e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
          />
        </Field>
      </div>
      <Field
        label="Parameter values"
        error={errors.match_values}
        hint="Values of status a network sends for this type. Each value can belong to one type only."
      >
        <TagInput
          ariaLabel="Parameter values"
          value={f.match_values}
          onChange={(v) => set('match_values', v)}
          lower
          placeholder="ftd first_deposit"
        />
      </Field>
      <div className="form-grid">
        <Checkbox checked={f.in_conversions} onChange={(v) => set('in_conversions', v)}>
          Include in conversions
        </Checkbox>
        <Checkbox checked={f.in_revenue} onChange={(v) => set('in_revenue', v)}>
          Include in revenue
        </Checkbox>
        <Checkbox checked={f.send_s2s} onChange={(v) => set('send_s2s', v)}>
          Send postback to traffic source
        </Checkbox>
        {!builtin && (
          <Checkbox checked={f.state === 'active'} onChange={(v) => set('state', v ? 'active' : 'disabled')}>
            Active
          </Checkbox>
        )}
      </div>
      <div className="form-grid">
        <Field label="Revenue column">
          <Select value={f.revenue_bucket} onChange={(e) => set('revenue_bucket', e.target.value)}>
            {BUCKETS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Offer capacity" hint="How this status changes the offer's daily cap count">
          <Segmented
            name="Offer capacity"
            value={f.cap_capacity}
            onChange={(v) => set('cap_capacity', v)}
            options={[
              { value: 'increase', label: 'Raise' },
              { value: 'none', label: 'Leave' },
              { value: 'decrease', label: 'Lower' },
            ]}
          />
        </Field>
      </div>
      <Field
        label="Next statuses"
        error={errors.next_types}
        hint="Statuses a conversion may move to from this one. None ticked means any."
      >
        <div className="choice-chips">
          {all
            .filter((t) => t.key !== f.key)
            .map((t) => (
              <Checkbox
                key={t.key}
                checked={f.next_types.includes(t.key)}
                onChange={(v) =>
                  set('next_types', v ? [...f.next_types, t.key] : f.next_types.filter((x) => x !== t.key))
                }
              >
                {t.name}
              </Checkbox>
            ))}
        </div>
      </Field>
    </Modal>
  );
}
