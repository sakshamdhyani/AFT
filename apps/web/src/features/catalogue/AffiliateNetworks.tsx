import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Entity } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { CopyField, Textarea } from '../../components/controls';
import { Field, Input, Select } from '../../components/ui';
import { canEdit, EntityListPage, type EditorProps, type ListConfig } from '../../grid/EntityListPage';
import { toast } from '../../lib/toast';
import { DOCS, EditorModal, useEntityForm } from './common';
import { dateAttrs, notesAttr } from './TrafficSources';

interface Form {
  name: string;
  template: string;
  offer_params: string;
  notes: string;
}
const empty: Form = { name: '', template: '', offer_params: '', notes: '' };
const fromEntity = (e: Entity): Form => ({
  name: e.name,
  template: (e.template as string) ?? '',
  offer_params: (e.offer_params as string) ?? '',
  notes: e.notes ?? '',
});

const POSTBACK_PARAMS =
  'subid, status, payout, tid, currency, cost, sub_id_1 … sub_id_30, lead_status, sale_status, rejected_status';

function NetworkEditor({ id, onClose }: EditorProps) {
  const me = useCurrentUser();
  const f = useEntityForm('affiliate-networks', id, empty, fromEntity);
  const [addMore, setAddMore] = useState(false);
  const templates = useQuery({
    queryKey: ['templates', 'affiliate-networks'],
    queryFn: () =>
      api<{ items: { key: string; name: string; offer_params: string }[] }>('/templates/affiliate-networks'),
    staleTime: Infinity,
  });
  const postback = useQuery({
    queryKey: ['postback-url'],
    queryFn: () => api<{ url: string }>('/affiliate-networks/postback-url'),
    staleTime: 300_000,
  });
  const readOnly = !!id && !canEdit(me, 'networks');

  const save = async () => {
    const saved = await f.submit({
      name: f.form.name,
      template: f.form.template || null,
      offer_params: f.form.offer_params.trim() || null,
      notes: f.form.notes || null,
    });
    if (!saved) return;
    toast.success(id ? 'Affiliate network saved' : 'Affiliate network created');
    if (addMore && !id) f.setForm(empty);
    else onClose();
  };

  return (
    <EditorModal
      title={id ? `Edit affiliate network: ${f.form.name}` : 'Create affiliate network'}
      isNew={!id}
      ready={f.ready}
      saving={f.saving}
      readOnly={readOnly}
      addMore={addMore}
      onAddMore={setAddMore}
      onSave={() => void save()}
      onClose={onClose}
    >
      <Field label="Template">
        <Select
          value={f.form.template}
          onChange={(e) => {
            const t = templates.data?.items.find((x) => x.key === e.target.value);
            f.setForm((cur) => ({
              ...cur,
              template: t?.key ?? '',
              name: t && !cur.name ? t.name : cur.name,
              offer_params: t ? t.offer_params : cur.offer_params,
            }));
          }}
        >
          <option value="">No template</option>
          {templates.data?.items.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Name" error={f.errors.name}>
        <Input value={f.form.name} onChange={(e) => f.set('name', e.target.value)} autoFocus />
      </Field>
      <Field
        label="Offer parameters"
        error={f.errors.offer_params}
        hint={
          <>
            Appended to every offer URL of this network, for example <code>aff_sub={'{subid}'}</code>.
          </>
        }
      >
        <Input
          value={f.form.offer_params}
          placeholder="your_sub={subid}"
          onChange={(e) => f.set('offer_params', e.target.value)}
        />
      </Field>
      <Field label="Postback URL" hint={`Give this URL to the network. Parameters: ${POSTBACK_PARAMS}.`}>
        {postback.data ? <CopyField value={postback.data.url} /> : <span className="muted">Loading…</span>}
      </Field>
      <Field label="Notes">
        <Textarea rows={3} value={f.form.notes} onChange={(e) => f.set('notes', e.target.value)} />
      </Field>
    </EditorModal>
  );
}

const config: ListConfig = {
  entity: 'affiliate-networks',
  page: 'affiliate_networks',
  title: 'Affiliate Networks',
  singular: 'affiliate network',
  section: 'networks',
  attributes: [
    notesAttr,
    { key: 'template', label: 'Template' },
    { key: 'offer_params', label: 'Offer parameters', width: 200 },
    { key: 'offers_count', label: 'Offers', align: 'right', width: 80 },
    ...dateAttrs,
  ],
  defaultColumns: [
    'profitability',
    'notes',
    'clicks',
    'conv_lead',
    'conv_sale',
    'conv_rejected',
    'cr',
    'epc_confirmed',
    'cpc',
    'revenue_confirmed',
    'cost',
    'profit_confirmed',
    'roi_confirmed',
    'offers_count',
  ],
  filters: ['state'],
  Editor: NetworkEditor,
  help: `${DOCS}#affiliate-networks`,
};

export function AffiliateNetworksPage() {
  return <EntityListPage cfg={config} />;
}
