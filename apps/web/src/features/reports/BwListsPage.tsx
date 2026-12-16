import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Segmented, Textarea } from '../../components/controls';
import { Modal } from '../../components/Modal';
import { Button, Field, Input, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

export interface BwList {
  id: string;
  name: string;
  kind: 'ip' | 'value';
  items: number;
  created_at: string;
}
interface BwListDetail {
  id: string;
  name: string;
  kind: 'ip' | 'value';
  items: string[];
  used_by: { id: string; name: string; campaign: string }[];
}

export const useBwLists = () =>
  useQuery({
    queryKey: ['bw-lists'],
    queryFn: () => api<{ items: BwList[] }>('/bw-lists').then((r) => r.items),
    staleTime: 30_000,
  });

/** Reports → Black and White Lists: named IP or value lists for flow filters. */
export function BwListsPage() {
  const me = useCurrentUser();
  const canEdit =
    me.user.role === 'admin' || me.permissions.some((p) => p.section === 'campaigns' && p.level === 'full');
  const lists = useBwLists();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  const remove = async (l: BwList) => {
    if (!confirm(`Delete the list "${l.name}"?`)) return;
    try {
      await api(`/bw-lists/${l.id}`, { method: 'DELETE' });
      toast.success('List deleted');
      void qc.invalidateQueries({ queryKey: ['bw-lists'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <>
      <PageHeader title="Black and White Lists">
        {canEdit && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus size={15} /> Create list
          </Button>
        )}
      </PageHeader>
      <p className="muted">
        Keep IP addresses or values (sub IDs, keywords, sites…) in one place and use them in flow filters:
        pick the list in an IP filter, or in any text filter such as Sub ID or Keyword. Use IS for a white
        list and IS NOT for a black list.
      </p>
      {lists.isLoading ? (
        <Spinner />
      ) : !lists.data?.length ? (
        <div className="empty-state">No lists yet.</div>
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th>Name</th>
              <th style={{ width: 120 }}>Type</th>
              <th className="num" style={{ width: 120 }}>
                Items
              </th>
              <th style={{ width: 200 }}>Created</th>
              <th style={{ width: 80 }} />
            </tr>
          </thead>
          <tbody>
            {lists.data.map((l) => (
              <tr key={l.id}>
                <td>
                  <button className="link" onClick={() => setEditing(l.id)}>
                    {l.name}
                  </button>
                </td>
                <td>{l.kind === 'ip' ? 'IP addresses' : 'Values'}</td>
                <td className="num">{l.items}</td>
                <td>{formatDateTime(l.created_at)}</td>
                <td className="cell-actions">
                  <button
                    className="icon-btn tiny"
                    aria-label={`Edit ${l.name}`}
                    onClick={() => setEditing(l.id)}
                  >
                    <Pencil size={14} />
                  </button>
                  {canEdit && (
                    <button
                      className="icon-btn tiny danger"
                      aria-label={`Delete ${l.name}`}
                      onClick={() => void remove(l)}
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
        <ListEditor
          id={editing === 'new' ? null : editing}
          readOnly={!canEdit}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function ListEditor({
  id,
  readOnly,
  onClose,
}: {
  id: string | null;
  readOnly: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['bw-lists', id],
    queryFn: () => api<BwListDetail>(`/bw-lists/${id}`),
    enabled: !!id,
  });
  const [form, setForm] = useState<{ name: string; kind: 'ip' | 'value'; items: string } | null>(
    id ? null : { name: '', kind: 'ip', items: '' },
  );
  const f =
    form ??
    (detail.data
      ? { name: detail.data.name, kind: detail.data.kind, items: detail.data.items.join('\n') }
      : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<NonNullable<typeof f>>) => f && setForm({ ...f, ...patch });
  const lines = f ? f.items.split('\n').filter((l) => l.trim()).length : 0;

  const save = async () => {
    if (!f) return;
    setSaving(true);
    setErrors({});
    try {
      if (id) await api(`/bw-lists/${id}`, { method: 'PATCH', body: { name: f.name, items: f.items } });
      else await api('/bw-lists', { method: 'POST', body: f });
      toast.success(id ? 'List saved' : 'List created');
      void qc.invalidateQueries({ queryKey: ['bw-lists'] });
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
      title={id ? `List: ${detail.data?.name ?? ''}` : 'New list'}
      width={600}
      footer={
        <>
          <Button onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {!readOnly && (
            <Button variant="primary" disabled={!f || saving || !f.name.trim()} onClick={() => void save()}>
              {saving ? 'Saving…' : id ? 'Save' : 'Create'}
            </Button>
          )}
        </>
      }
    >
      {!f ? (
        <Spinner />
      ) : (
        <>
          <Field label="Name" error={errors.name}>
            <Input
              value={f.name}
              disabled={readOnly}
              autoFocus={!id}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          <Field label="Type" hint={id ? 'The type cannot change after creation' : undefined}>
            <Segmented
              name="List type"
              value={f.kind}
              onChange={(v) => !id && set({ kind: v })}
              options={[
                { value: 'ip', label: 'IP addresses' },
                { value: 'value', label: 'Values' },
              ]}
            />
          </Field>
          <Field
            label={`Items (${lines})`}
            error={errors.items}
            hint={
              f.kind === 'ip'
                ? 'One per line: 203.0.113.7, 10.0.0.0/8 or an IPv6 address or block'
                : 'One value per line'
            }
          >
            <Textarea
              rows={12}
              className="mono"
              aria-label="List items"
              disabled={readOnly}
              value={f.items}
              onChange={(e) => set({ items: e.target.value })}
            />
          </Field>
          {detail.data && detail.data.used_by.length > 0 && (
            <p className="muted small">
              Used by: {detail.data.used_by.map((u) => `${u.campaign} › ${u.name}`).join(', ')}
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
