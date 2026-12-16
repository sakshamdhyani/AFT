import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors, useMetrics } from '../../api/entities';
import { Modal } from '../../components/Modal';
import { Button, Field, Input, PageHeader, Select, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

interface CustomMetric {
  id: string;
  key: string;
  name: string;
  formula: string;
  format: 'number' | 'percent' | 'money';
  decimals: number;
}

/** Settings → Custom metrics (docs/build/06 §1): formulas over other metrics, usable in every grid. */
export function CustomMetricsPage() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['custom-metrics'],
    queryFn: () => api<{ items: CustomMetric[] }>('/custom-metrics').then((r) => r.items),
  });
  const [editing, setEditing] = useState<CustomMetric | 'new' | null>(null);

  const remove = async (m: CustomMetric) => {
    if (!confirm(`Delete "${m.name}"?`)) return;
    try {
      await api(`/custom-metrics/${m.id}`, { method: 'DELETE' });
      toast.success('Metric deleted');
      void qc.invalidateQueries({ queryKey: ['custom-metrics'] });
      void qc.invalidateQueries({ queryKey: ['metrics'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <>
      <PageHeader title="Custom metrics">
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={15} /> Create
        </Button>
      </PageHeader>
      <p className="muted">
        Build your own columns from existing metrics with + − × ÷ and brackets, for example{' '}
        <code>cost / conv_ftd</code> or <code>(revenue_all - cost) / clicks * 1000</code>.
      </p>
      {list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <div className="empty-state">No custom metrics yet.</div>
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th>Name</th>
              <th>Key</th>
              <th>Formula</th>
              <th>Format</th>
              <th style={{ width: 80 }} />
            </tr>
          </thead>
          <tbody>
            {list.data.map((m) => (
              <tr key={m.id}>
                <td>
                  <button className="link" onClick={() => setEditing(m)}>
                    {m.name}
                  </button>
                </td>
                <td className="mono small">{m.key}</td>
                <td className="mono small">{m.formula}</td>
                <td>
                  {m.format}, {m.decimals} dp
                </td>
                <td className="cell-actions">
                  <button
                    className="icon-btn tiny"
                    aria-label={`Edit ${m.name}`}
                    onClick={() => setEditing(m)}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    className="icon-btn tiny danger"
                    aria-label={`Delete ${m.name}`}
                    onClick={() => void remove(m)}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <MetricEditor metric={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function MetricEditor({ metric, onClose }: { metric: CustomMetric | null; onClose: () => void }) {
  const qc = useQueryClient();
  const metrics = useMetrics();
  const [f, setF] = useState({
    name: metric?.name ?? '',
    formula: metric?.formula ?? '',
    format: metric?.format ?? 'number',
    decimals: metric?.decimals ?? 2,
  });
  const [check, setCheck] = useState<{ ok: boolean; error?: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!f.formula.trim()) return setCheck(null);
    const t = setTimeout(async () => {
      const r = await api<{ ok: boolean; error?: string }>('/custom-metrics/validate', {
        method: 'POST',
        body: { formula: f.formula },
      }).catch(() => null);
      setCheck(r);
    }, 300);
    return () => clearTimeout(t);
  }, [f.formula]);

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      if (metric) await api(`/custom-metrics/${metric.id}`, { method: 'PATCH', body: f });
      else await api('/custom-metrics', { method: 'POST', body: f });
      toast.success(metric ? 'Metric saved' : 'Metric created');
      void qc.invalidateQueries({ queryKey: ['custom-metrics'] });
      void qc.invalidateQueries({ queryKey: ['metrics'] });
      onClose();
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const insert = (key: string) =>
    setF((x) => ({
      ...x,
      formula: `${x.formula}${x.formula && !/[\s(]$/.test(x.formula) ? ' ' : ''}${key}`,
    }));

  return (
    <Modal
      open
      onClose={onClose}
      title={metric ? `Edit metric: ${metric.name}` : 'New custom metric'}
      width={640}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving || check?.ok === false} onClick={() => void save()}>
            {saving ? 'Saving…' : metric ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <Field label="Name" error={errors.name}>
        <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
      </Field>
      <Field
        label="Formula"
        error={errors.formula || (check && !check.ok ? check.error : undefined)}
        hint={check?.ok ? 'Formula is valid' : 'Metric keys, numbers, + - * / and brackets'}
      >
        <Input
          className="input mono"
          value={f.formula}
          onChange={(e) => setF({ ...f, formula: e.target.value })}
        />
      </Field>
      <Field label="Insert a metric">
        <Select value="" onChange={(e) => e.target.value && insert(e.target.value)}>
          <option value="">Choose…</option>
          {metrics.data
            ?.filter((m) => m.key !== metric?.key)
            .map((m) => (
              <option key={m.key} value={m.key}>
                {m.label} ({m.key})
              </option>
            ))}
        </Select>
      </Field>
      <div className="form-grid">
        <Field label="Format">
          <Select
            value={f.format}
            onChange={(e) => setF({ ...f, format: e.target.value as CustomMetric['format'] })}
          >
            <option value="number">Number</option>
            <option value="percent">Percent</option>
            <option value="money">Money</option>
          </Select>
        </Field>
        <Field label="Decimals">
          <Input
            type="number"
            min={0}
            max={6}
            value={f.decimals}
            onChange={(e) => setF({ ...f, decimals: Math.max(0, Math.min(6, Number(e.target.value) || 0)) })}
          />
        </Field>
      </div>
    </Modal>
  );
}
