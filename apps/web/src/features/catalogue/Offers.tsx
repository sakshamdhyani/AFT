import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, uploadZip, type Entity, type EntityPath } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { CountrySelect } from '../../components/CountrySelect';
import { Checkbox, Segmented, Tabs, Textarea, Toggle } from '../../components/controls';
import { Button, Field, Input, Select } from '../../components/ui';
import {
  canCreate,
  canEdit,
  EntityListPage,
  type EditorProps,
  type ListConfig,
} from '../../grid/EntityListPage';
import { timeZones } from '../../lib/timezones';

const TIMEZONES = timeZones();
import { toast } from '../../lib/toast';
import {
  DOCS,
  EditorModal,
  EntityPicker,
  GroupPicker,
  PageFields,
  emptyPage,
  pageFromEntity,
  pageToBody,
  useEntityForm,
  ZipUpload,
  type PageForm,
} from './common';
import { dateAttrs, notesAttr } from './TrafficSources';

const CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'INR',
  'RUB',
  'UAH',
  'BRL',
  'CAD',
  'AUD',
  'JPY',
  'CNY',
  'TRY',
  'PLN',
  'KZT',
];

interface Form extends PageForm {
  name: string;
  group_id: string | null;
  affiliate_network_id: string | null;
  countries: string[];
  payout_type: 'cpa' | 'cpc';
  payout: string;
  currency: string;
  payout_from_param: boolean;
  cap_enabled: boolean;
  cap_daily: string;
  cap_timezone: string;
  cap_alt_offer_id: string | null;
  values: { key: string; value: string }[];
  notes: string;
  folder: string | null;
}

const empty: Form = {
  ...emptyPage,
  name: '',
  group_id: null,
  affiliate_network_id: null,
  countries: [],
  payout_type: 'cpa',
  payout: '0',
  currency: 'USD',
  payout_from_param: true,
  cap_enabled: false,
  cap_daily: '',
  cap_timezone: 'UTC',
  cap_alt_offer_id: null,
  values: [],
  notes: '',
  folder: null,
};

const fromEntity = (e: Entity): Form => ({
  ...pageFromEntity(e),
  name: e.name,
  group_id: (e.group_id as string) ?? null,
  affiliate_network_id: (e.affiliate_network_id as string) ?? null,
  countries: ((e.countries as string[]) ?? []).map((c) => c.trim()),
  payout_type: (e.payout_type as 'cpa' | 'cpc') ?? 'cpa',
  payout: String(Number(e.payout ?? 0)),
  currency: ((e.currency as string) ?? 'USD').trim(),
  payout_from_param: e.payout_from_param !== false,
  cap_enabled: !!e.cap_enabled,
  cap_daily: e.cap_daily ? String(e.cap_daily) : '',
  cap_timezone: (e.cap_timezone as string) ?? 'UTC',
  cap_alt_offer_id: (e.cap_alt_offer_id as string) ?? null,
  values: Object.entries((e.values as Record<string, string>) ?? {}).map(([key, value]) => ({ key, value })),
  notes: e.notes ?? '',
  folder: (e.folder as string) ?? null,
});

type Tab = 'main' | 'settings' | 'values' | 'notes';

/** File count of a local landing/offer. */
export function useFiles(entity: EntityPath, id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [entity, 'files', id],
    queryFn: () =>
      api<{ items: { path: string; size: number }[] }>(`/${entity}/${id}/files`).then((r) => r.items),
    enabled: !!id && enabled,
  });
}

/** Saves, then uploads the chosen ZIP for local pages; returns false when anything failed. */
export async function uploadAfterSave(
  entity: EntityPath,
  saved: Entity,
  file: File | null,
  qc: ReturnType<typeof useQueryClient>,
): Promise<boolean> {
  if (!file || saved.type !== 'local') return true;
  try {
    const r = await uploadZip(entity, saved.id, file);
    void qc.invalidateQueries({ queryKey: [entity] });
    if (r.skipped.length)
      toast.success(`Uploaded ${r.files} files; skipped ${r.skipped.length} non-static files`);
    return true;
  } catch (e) {
    toast.error(`Saved, but the upload failed: ${errorText(e)}`);
    return false;
  }
}

function OfferEditor({ id, onClose }: EditorProps) {
  const me = useCurrentUser();
  const qc = useQueryClient();
  const f = useEntityForm('offers', id, empty, fromEntity);
  const [tab, setTab] = useState<Tab>('main');
  const [addMore, setAddMore] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const files = useFiles('offers', id, f.form.type === 'local' && !!f.form.folder);
  const readOnly = !!id && !canEdit(me, 'offers');
  const { form, set, errors } = f;

  const save = async () => {
    if (form.values.some((v) => !v.key.trim())) {
      setTab('values');
      return toast.error('Every value needs a name');
    }
    const saved = await f.submit({
      name: form.name,
      group_id: form.group_id,
      affiliate_network_id: form.affiliate_network_id,
      ...pageToBody(form),
      countries: form.countries,
      payout_type: form.payout_type,
      payout: form.payout.trim() || '0',
      currency: form.currency,
      payout_from_param: form.payout_from_param,
      cap_enabled: form.cap_enabled,
      cap_daily: form.cap_enabled && form.cap_daily ? Number(form.cap_daily) : null,
      cap_timezone: form.cap_timezone,
      cap_alt_offer_id: form.cap_enabled ? form.cap_alt_offer_id : null,
      values: Object.fromEntries(form.values.map((v) => [v.key.trim(), v.value])),
      notes: form.notes || null,
    });
    if (!saved) {
      const firstErr = Object.keys(f.errors)[0];
      if (firstErr && ['countries', 'payout', 'cap_daily', 'cap_alt_offer_id', 'currency'].includes(firstErr))
        setTab('settings');
      return;
    }
    if (!(await uploadAfterSave('offers', saved, file, qc))) return;
    toast.success(id ? 'Offer saved' : 'Offer created');
    if (addMore && !id) {
      f.setForm(empty);
      setFile(null);
      setTab('main');
    } else onClose();
  };

  const settingsErr = ['payout', 'cap_daily', 'cap_alt_offer_id', 'currency', 'countries'].some(
    (k) => errors[k],
  );

  return (
    <EditorModal
      title={id ? `Edit offer: ${form.name}` : 'Create offer'}
      isNew={!id}
      ready={f.ready}
      saving={f.saving}
      readOnly={readOnly}
      addMore={addMore}
      onAddMore={setAddMore}
      onSave={() => void save()}
      onClose={onClose}
      width={720}
    >
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'main', label: 'Main' },
          { key: 'settings', label: 'Settings', badge: settingsErr ? <span className="dot-err" /> : null },
          {
            key: 'values',
            label: 'Values',
            badge: form.values.length ? <span className="badge">{form.values.length}</span> : null,
          },
          { key: 'notes', label: 'Notes' },
        ]}
      />
      <div className="tab-body">
        {tab === 'main' && (
          <>
            <Field label="Offer name" error={errors.name}>
              <div className="name-with-chips">
                <Input value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
                {form.countries.length > 0 && (
                  <span className="muted small">
                    {form.countries.slice(0, 6).join(', ')}
                    {form.countries.length > 6 ? '…' : ''}
                  </span>
                )}
              </div>
            </Field>
            <div className="form-grid">
              <Field label="Group" error={errors.group_id}>
                <GroupPicker
                  kind="offer"
                  value={form.group_id}
                  onChange={(v) => set('group_id', v)}
                  canCreate={canCreate(me, 'offers')}
                />
              </Field>
              <Field label="Affiliate network" error={errors.affiliate_network_id}>
                <EntityPicker
                  entity="affiliate-networks"
                  ariaLabel="Affiliate network"
                  value={form.affiliate_network_id}
                  onChange={(v) => set('affiliate_network_id', v)}
                  createBody={canCreate(me, 'networks') ? (name) => ({ name }) : undefined}
                />
              </Field>
            </div>
            <PageFields
              form={form}
              set={(k, v) => set(k, v as never)}
              errors={errors}
              urlLabel="Offer URL"
              local={
                <ZipUpload
                  file={file}
                  onFile={setFile}
                  folder={form.folder}
                  folderPrefix="/offer"
                  fileCount={files.data?.length}
                />
              }
            />
          </>
        )}
        {tab === 'settings' && (
          <>
            <Field
              label="Countries"
              error={errors.countries}
              hint="Empty means all countries. Used by reports and flow filters."
            >
              <CountrySelect value={form.countries} onChange={(v) => set('countries', v)} />
            </Field>
            <Field label="Payout type">
              <Segmented
                name="Payout type"
                value={form.payout_type}
                onChange={(v) => set('payout_type', v)}
                options={[
                  { value: 'cpa', label: 'CPA (per action)' },
                  { value: 'cpc', label: 'CPC (per click)' },
                ]}
              />
            </Field>
            <div className="form-grid">
              <Field label="Payout" error={errors.payout}>
                <div className="inline-form">
                  <Input
                    type="number"
                    aria-label="Payout"
                    min={0}
                    step="0.01"
                    value={form.payout}
                    onChange={(e) => set('payout', e.target.value)}
                  />
                  <Select
                    aria-label="Currency"
                    value={form.currency}
                    onChange={(e) => set('currency', e.target.value)}
                    style={{ width: 90 }}
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </div>
              </Field>
              <Field label=" ">
                <Checkbox checked={form.payout_from_param} onChange={(v) => set('payout_from_param', v)}>
                  From param &apos;payout&apos; in the postback
                </Checkbox>
              </Field>
            </div>
            <div className="form-section">
              <h3>
                Conversion cap{' '}
                <Toggle
                  checked={form.cap_enabled}
                  onChange={(v) => set('cap_enabled', v)}
                  label={form.cap_enabled ? 'On' : 'Off'}
                />
              </h3>
              {form.cap_enabled && (
                <div className="form-grid">
                  <Field label="Daily cap" error={errors.cap_daily}>
                    <Input
                      type="number"
                      min={1}
                      value={form.cap_daily}
                      onChange={(e) => set('cap_daily', e.target.value)}
                    />
                  </Field>
                  <Field label="Time zone" hint="When the daily counter resets.">
                    <Select value={form.cap_timezone} onChange={(e) => set('cap_timezone', e.target.value)}>
                      {TIMEZONES.map((z) => (
                        <option key={z}>{z}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Alternative offer"
                    error={errors.cap_alt_offer_id}
                    hint="Gets the traffic once the cap is reached."
                  >
                    <EntityPicker
                      entity="offers"
                      ariaLabel="Alternative offer"
                      value={form.cap_alt_offer_id}
                      exclude={id}
                      onChange={(v) => set('cap_alt_offer_id', v)}
                    />
                  </Field>
                </div>
              )}
            </div>
          </>
        )}
        {tab === 'values' && (
          <>
            <p className="muted small">
              Up to 10 named values. Use them on landings as <code>{'{offer_value:NAME}'}</code>.
            </p>
            {form.values.map((v, i) => (
              <div className="inline-form value-row" key={i}>
                <Input
                  aria-label="Value name"
                  placeholder="name"
                  value={v.key}
                  onChange={(e) =>
                    set(
                      'values',
                      form.values.map((x, j) =>
                        j === i ? { ...x, key: e.target.value.replace(/[^A-Za-z0-9_]/g, '') } : x,
                      ),
                    )
                  }
                />
                <Input
                  aria-label="Value"
                  placeholder="value"
                  value={v.value}
                  onChange={(e) =>
                    set(
                      'values',
                      form.values.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                    )
                  }
                />
                <button
                  type="button"
                  className="icon-btn danger"
                  aria-label="Remove value"
                  onClick={() =>
                    set(
                      'values',
                      form.values.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {errors.values && <p className="field-error">{errors.values}</p>}
            <Button
              type="button"
              disabled={form.values.length >= 10}
              onClick={() => set('values', [...form.values, { key: '', value: '' }])}
            >
              <Plus size={15} /> Add value
            </Button>
          </>
        )}
        {tab === 'notes' && (
          <Field label="Notes">
            <Textarea rows={8} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        )}
      </div>
    </EditorModal>
  );
}

const config: ListConfig = {
  entity: 'offers',
  page: 'offers',
  title: 'Offers',
  singular: 'offer',
  section: 'offers',
  groupKind: 'offer',
  attributes: [
    { key: 'group', label: 'Group', width: 140 },
    notesAttr,
    { key: 'countries', label: 'Country', width: 110 },
    { key: 'affiliate_network', label: 'Affiliate Network', width: 160 },
    { key: 'type', label: 'Type' },
    { key: 'url', label: 'URL', width: 220 },
    {
      key: 'payout',
      label: 'Payout',
      align: 'right',
      render: (v, r) => (v ? `${Number(v).toFixed(2)} ${String(r.currency ?? '')}` : ''),
    },
    { key: 'payout_type', label: 'Payout type', render: (v) => String(v ?? '').toUpperCase() },
    { key: 'currency', label: 'Currency' },
    { key: 'cap_daily', label: 'Conversion cap', align: 'right' },
    { key: 'group_id', label: 'Group ID' },
    { key: 'affiliate_network_id', label: 'Affiliate network ID' },
    ...dateAttrs,
  ],
  defaultColumns: [
    'profitability',
    'group',
    'countries',
    'affiliate_network',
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
    'cap_daily',
  ],
  filters: ['group', 'network', 'state'],
  Editor: OfferEditor,
  preview: true,
  help: `${DOCS}#offers`,
};

export function OffersPage() {
  return <EntityListPage cfg={config} />;
}
