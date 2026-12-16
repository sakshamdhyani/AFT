import { useQuery } from '@tanstack/react-query';
import { NotebookPen } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Entity } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Checkbox, Textarea } from '../../components/controls';
import { Field, Input, Select } from '../../components/ui';
import { canEdit, EntityListPage, type EditorProps, type ListConfig } from '../../grid/EntityListPage';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';
import { DOCS, EditorModal, useEntityForm } from './common';

export interface ParamDef {
  name: string;
  placeholder: string;
  label?: string;
}
interface TemplatesResponse {
  items: { key: string; name: string; parameters: Record<string, ParamDef>; s2s_postback_url?: string }[];
  fixed_params: { key: string; label: string }[];
  sub_id_count: number;
}

const S2S_STATUSES = [
  ['lead', 'Lead'],
  ['sale', 'Sale'],
  ['rejected', 'Rejected'],
  ['registration', 'Registration'],
  ['deposit', 'Deposit'],
] as const;

interface Form {
  name: string;
  template: string;
  traffic_loss: string;
  s2s_postback_url: string;
  s2s_method: 'GET' | 'POST';
  s2s_statuses: string[];
  parameters: Record<string, ParamDef>;
  notes: string;
}

const empty: Form = {
  name: '',
  template: '',
  traffic_loss: '0',
  s2s_postback_url: '',
  s2s_method: 'GET',
  s2s_statuses: ['sale'],
  parameters: {},
  notes: '',
};

const fromEntity = (e: Entity): Form => ({
  name: e.name,
  template: (e.template as string) ?? '',
  traffic_loss: String(Number(e.traffic_loss ?? 0)),
  s2s_postback_url: (e.s2s_postback_url as string) ?? '',
  s2s_method: (e.s2s_method as 'GET' | 'POST') ?? 'GET',
  s2s_statuses: (e.s2s_statuses as string[]) ?? ['sale'],
  parameters: (e.parameters as Record<string, ParamDef>) ?? {},
  notes: e.notes ?? '',
});

/** Parameters table (docs/AFT-UI-spec.md §2.6): fixed rows, then Sub Id 1..30 with editable names. */
export function ParametersTable({
  value,
  onChange,
  fixed,
  subIds,
}: {
  value: Record<string, ParamDef>;
  onChange: (v: Record<string, ParamDef>) => void;
  fixed: { key: string; label: string }[];
  subIds: number;
}) {
  const rows = [
    ...fixed.map((f) => ({ key: f.key, label: f.label, fixed: true })),
    ...Array.from({ length: subIds }, (_, i) => ({
      key: `sub_id_${i + 1}`,
      label: `Sub Id ${i + 1}`,
      fixed: false,
    })),
  ];
  const upd = (key: string, patch: Partial<ParamDef>) => {
    const cur = value[key] ?? { name: '', placeholder: '' };
    const next = { ...cur, ...patch };
    const n = { ...value };
    if (!next.name && !next.placeholder && !next.label) delete n[key];
    else n[key] = next;
    onChange(n);
  };
  return (
    <table className="table params-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Parameter</th>
          <th aria-hidden />
          <th>Placeholder or value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const v = value[r.key];
          return (
            <tr key={r.key}>
              <td>
                {r.fixed ? (
                  <span className="muted">{r.label}</span>
                ) : (
                  <input
                    className="input input-sm"
                    aria-label={`${r.label} name`}
                    placeholder={r.label}
                    value={v?.label ?? ''}
                    onChange={(e) => upd(r.key, { label: e.target.value || undefined })}
                  />
                )}
              </td>
              <td>
                <input
                  className="input input-sm"
                  aria-label={`${r.label} parameter`}
                  placeholder={r.key}
                  value={v?.name ?? ''}
                  onChange={(e) => upd(r.key, { name: e.target.value })}
                />
              </td>
              <td className="muted eq">=</td>
              <td>
                <input
                  className="input input-sm"
                  aria-label={`${r.label} placeholder`}
                  placeholder="{placeholder}"
                  value={v?.placeholder ?? ''}
                  onChange={(e) => upd(r.key, { placeholder: e.target.value })}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function SourceEditor({ id, onClose }: EditorProps) {
  const me = useCurrentUser();
  const f = useEntityForm('traffic-sources', id, empty, fromEntity);
  const [addMore, setAddMore] = useState(false);
  const templates = useQuery({
    queryKey: ['templates', 'traffic-sources'],
    queryFn: () => api<TemplatesResponse>('/templates/traffic-sources'),
    staleTime: Infinity,
  });
  const readOnly = !!id && !canEdit(me, 'sources');

  const applyTemplate = (key: string) => {
    const t = templates.data?.items.find((x) => x.key === key);
    if (!t) return f.set('template', '');
    f.setForm((cur) => ({
      ...cur,
      template: t.key,
      name: cur.name || t.name,
      parameters: t.parameters,
      s2s_postback_url: t.s2s_postback_url ?? cur.s2s_postback_url,
    }));
  };

  const save = async () => {
    const tl = Number(f.form.traffic_loss || 0);
    const saved = await f.submit({
      name: f.form.name,
      template: f.form.template || null,
      traffic_loss: Number.isFinite(tl) ? tl : 0,
      s2s_postback_url: f.form.s2s_postback_url.trim() || null,
      s2s_method: f.form.s2s_method,
      s2s_statuses: f.form.s2s_statuses,
      parameters: f.form.parameters,
      notes: f.form.notes || null,
    });
    if (!saved) return;
    toast.success(id ? 'Traffic source saved' : 'Traffic source created');
    if (addMore && !id) f.setForm(empty);
    else onClose();
  };

  return (
    <EditorModal
      title={id ? `Edit traffic source: ${f.form.name}` : 'Create traffic source'}
      isNew={!id}
      ready={f.ready}
      saving={f.saving}
      readOnly={readOnly}
      addMore={addMore}
      onAddMore={setAddMore}
      onSave={() => void save()}
      onClose={onClose}
      width={760}
    >
      <Field label="From template">
        <Select value={f.form.template} onChange={(e) => applyTemplate(e.target.value)}>
          <option value="">No template</option>
          {templates.data?.items.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="form-grid">
        <Field label="Name" error={f.errors.name}>
          <Input value={f.form.name} onChange={(e) => f.set('name', e.target.value)} autoFocus />
        </Field>
        <Field
          label="Traffic loss, %"
          error={f.errors.traffic_loss}
          hint="Share of clicks the source reports but never delivers."
        >
          <Input
            type="number"
            min={0}
            max={100}
            step="0.01"
            value={f.form.traffic_loss}
            onChange={(e) => f.set('traffic_loss', e.target.value)}
          />
        </Field>
      </div>
      <Field
        label="S2S postback URL"
        error={f.errors.s2s_postback_url}
        hint={
          <>
            Called on conversions. Macros: <code>{'{external_id}'}</code> <code>{'{sub_id_1}'}</code>{' '}
            <code>{'{status}'}</code> <code>{'{payout}'}</code> <code>{'{currency}'}</code>
          </>
        }
      >
        <div className="inline-form">
          <Select
            aria-label="S2S method"
            value={f.form.s2s_method}
            onChange={(e) => f.set('s2s_method', e.target.value as 'GET' | 'POST')}
            style={{ width: 90 }}
          >
            <option>GET</option>
            <option>POST</option>
          </Select>
          <Input
            value={f.form.s2s_postback_url}
            placeholder="https://source.example/postback?clickid={external_id}&payout={payout}"
            onChange={(e) => f.set('s2s_postback_url', e.target.value)}
          />
        </div>
      </Field>
      <Field label="Send postbacks for">
        <div className="check-row">
          {S2S_STATUSES.map(([k, l]) => (
            <Checkbox
              key={k}
              checked={f.form.s2s_statuses.includes(k)}
              onChange={(on) =>
                f.set(
                  's2s_statuses',
                  on ? [...f.form.s2s_statuses, k] : f.form.s2s_statuses.filter((s) => s !== k),
                )
              }
            >
              {l}
            </Checkbox>
          ))}
        </div>
      </Field>
      <div className="form-section">
        <h3>Parameters</h3>
        <p className="muted small">
          Which URL parameters this source passes and the placeholder it fills them with.{' '}
          <a href={`${DOCS}#traffic-sources`} target="_blank" rel="noreferrer">
            Learn more
          </a>
        </p>
        {templates.data && (
          <ParametersTable
            value={f.form.parameters}
            onChange={(v) => f.set('parameters', v)}
            fixed={templates.data.fixed_params}
            subIds={templates.data.sub_id_count}
          />
        )}
      </div>
      <Field label="Notes">
        <Textarea rows={3} value={f.form.notes} onChange={(e) => f.set('notes', e.target.value)} />
      </Field>
    </EditorModal>
  );
}

export const notesAttr = {
  key: 'notes',
  label: 'Notes',
  align: 'center' as const,
  width: 60,
  render: (v: unknown) =>
    v ? (
      <span title={String(v)} className="notes-icon">
        <NotebookPen size={14} />
      </span>
    ) : null,
};
export const dateAttrs = [
  { key: 'created_at', label: 'Created', width: 170, render: (v: unknown) => formatDateTime(v) },
  { key: 'updated_at', label: 'Updated', width: 170, render: (v: unknown) => formatDateTime(v) },
];

const config: ListConfig = {
  entity: 'traffic-sources',
  page: 'traffic_sources',
  title: 'Traffic Sources',
  singular: 'traffic source',
  section: 'sources',
  attributes: [
    notesAttr,
    { key: 'template', label: 'Template' },
    { key: 'traffic_loss', label: 'Traffic loss, %', align: 'right' },
    { key: 's2s_postback', label: 'S2S postback', render: (v) => (v ? 'Yes' : 'No') },
    ...dateAttrs,
  ],
  defaultColumns: [
    'profitability',
    'notes',
    'clicks',
    'cost',
    'conv_lead',
    'conv_sale',
    'conv_rejected',
    'revenue_confirmed',
    'roi_confirmed',
    'epc_confirmed',
    'cpc',
    'profit_confirmed',
    'cr',
  ],
  filters: ['state'],
  Editor: SourceEditor,
  help: `${DOCS}#traffic-sources`,
};

export function TrafficSourcesPage() {
  return <EntityListPage cfg={config} />;
}
