import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { CountrySelect } from '../../components/CountrySelect';
import { MultiSelect } from '../../components/MultiSelect';
import { useBwLists } from '../reports/BwListsPage';
import { useGeoProfiles } from '../maintenance/GeoProfilesPage';
import { Checkbox, Segmented, Tabs, Textarea, Toggle } from '../../components/controls';
import { Button, Field, Input, Select } from '../../components/ui';
import { timeZones } from '../../lib/timezones';
import { toast } from '../../lib/toast';
import { ACTIONS, EditorModal, EntityPicker, REDIRECT_TYPES } from '../catalogue/common';
import {
  DAYS,
  FILTER_TYPES,
  filterType,
  newFilter,
  type FilterDef,
  type Flow,
  type Share,
} from './flowTypes';

const TIMEZONES = timeZones();

interface Form {
  name: string;
  type: Flow['type'];
  weight: string;
  collect_clicks: boolean;
  state: Flow['state'];
  schema: Flow['schema'];
  offer_select: Flow['offer_select'];
  redirect_url: string;
  redirect_type: string;
  action: string;
  action_payload: string;
  filter_mode: 'and' | 'or';
  filters: FilterDef[];
  direct_share: number;
  landings: Share[];
  offers: Share[];
}

const fromFlow = (f: Flow | null, type: Flow['type']): Form => ({
  name: f?.name ?? '',
  type: f?.type ?? type,
  weight: String(Number(f?.weight ?? 100)),
  collect_clicks: f?.collect_clicks ?? true,
  state: f?.state ?? 'active',
  schema: f?.schema ?? (type === 'forced' ? 'action' : 'landings_offers'),
  offer_select: f?.offer_select ?? 'after_click',
  redirect_url: f?.redirect_url ?? '',
  redirect_type: f?.redirect_type ?? 'http302',
  action: f?.action ?? 'not_found',
  action_payload: f?.action_payload ?? '',
  filter_mode: f?.filter_mode ?? 'and',
  filters: f?.filters ?? [],
  direct_share: Number(f?.direct_share ?? 0),
  landings: (f?.landings ?? []).map((l) => ({
    id: l.landing_id,
    name: l.name,
    share: Number(l.share),
    state: l.state,
  })),
  offers: (f?.offers ?? []).map((o) => ({
    id: o.offer_id,
    name: o.name,
    share: Number(o.share),
    state: o.state,
  })),
});

type Tab = 'main' | 'schema' | 'filters';

/** Flow editor modal: Main | Schema | Filters (docs/AFT-UI-spec.md §8.2). */
export function FlowEditor({
  campaignId,
  flow,
  newType,
  readOnly,
  onClose,
}: {
  campaignId: string;
  flow: Flow | null;
  newType: Flow['type'];
  readOnly: boolean;
  onClose: () => void;
}) {
  const [form, setForm] = useState<Form>(() => fromFlow(flow, newType));
  const [tab, setTab] = useState<Tab>('main');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setErrors({});
    if (!form.name.trim()) {
      setTab('main');
      return setErrors({ name: 'Required' });
    }
    const body = {
      name: form.name.trim(),
      type: form.type,
      weight: Number(form.weight) || 0,
      collect_clicks: form.collect_clicks,
      state: form.state,
      schema: form.schema,
      offer_select: form.offer_select,
      redirect_url: form.schema === 'redirect' ? form.redirect_url.trim() : null,
      redirect_type: form.schema === 'redirect' ? form.redirect_type : null,
      action: form.schema === 'action' ? form.action : null,
      action_payload:
        form.schema === 'action' && ['show_text', 'show_html', 'send_to_campaign'].includes(form.action)
          ? form.action_payload
          : null,
      filter_mode: form.filter_mode,
      filters: form.filters.map(cleanFilter),
      direct_share: form.direct_share,
      landings: form.landings.map((l) => ({ landing_id: l.id, share: l.share, state: l.state })),
      offers: form.offers.map((o) => ({ offer_id: o.id, share: o.share, state: o.state })),
    };
    setSaving(true);
    try {
      if (flow) await api(`/flows/${flow.id}`, { method: 'PATCH', body });
      else await api(`/campaigns/${campaignId}/flows`, { method: 'POST', body });
      void qc.invalidateQueries({ queryKey: ['flows', campaignId] });
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      toast.success(flow ? 'Flow saved' : 'Flow created');
      onClose();
    } catch (e) {
      const fe = fieldErrors(e);
      setErrors(fe);
      if (fe.redirect_url || fe.action || fe.action_payload || fe.landings || fe.offers) setTab('schema');
      else if (fe.filters) setTab('filters');
      else setTab('main');
      toast.error(errorText(e, 'Could not save the flow'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <EditorModal
      title={flow ? `Edit flow: ${flow.name}` : `Create ${newType} flow`}
      isNew={!flow}
      ready
      saving={saving}
      readOnly={readOnly}
      addMore={false}
      onAddMore={() => undefined}
      onSave={() => void save()}
      onClose={onClose}
      width={760}
    >
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'main', label: 'Main' },
          {
            key: 'schema',
            label: 'Schema',
            badge:
              errors.redirect_url ||
              errors.action ||
              errors.action_payload ||
              errors.landings ||
              errors.offers ? (
                <span className="dot-err" />
              ) : null,
          },
          {
            key: 'filters',
            label: 'Filters',
            badge: form.filters.length ? (
              <span className="badge">{form.filters.length}</span>
            ) : errors.filters ? (
              <span className="dot-err" />
            ) : null,
          },
        ]}
      />
      <div className="tab-body">
        {tab === 'main' && (
          <>
            <Field label="Name" error={errors.name}>
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
            </Field>
            <Field
              label="Type"
              error={errors.type}
              hint="Forced flows run first, then regular flows; the default flow catches what is left."
            >
              <Segmented
                name="Flow type"
                value={form.type}
                onChange={(v) => set('type', v)}
                options={[
                  { value: 'forced', label: 'Forced' },
                  { value: 'regular', label: 'Regular' },
                  { value: 'default', label: 'Default' },
                ]}
              />
            </Field>
            <div className="form-grid">
              <Field label="Weight" hint="Used with weight-based rotation">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={form.weight}
                  onChange={(e) => set('weight', e.target.value)}
                  disabled={form.type !== 'regular'}
                />
              </Field>
              <Field label="Status">
                <Toggle
                  checked={form.state === 'active'}
                  onChange={(v) => set('state', v ? 'active' : 'disabled')}
                  label={form.state === 'active' ? 'Active' : 'Disabled'}
                />
              </Field>
            </div>
            <Checkbox checked={form.collect_clicks} onChange={(v) => set('collect_clicks', v)}>
              Collect clicks (off keeps this traffic out of statistics)
            </Checkbox>
          </>
        )}
        {tab === 'schema' && <SchemaTab form={form} set={set} errors={errors} campaignId={campaignId} />}
        {tab === 'filters' && <FiltersTab form={form} set={set} error={errors.filters} />}
      </div>
    </EditorModal>
  );
}

function cleanFilter(f: FilterDef): FilterDef {
  const out: FilterDef = { ...f };
  if (out.values) out.values = out.values.map((v) => v.trim()).filter(Boolean);
  if (out.type === 'limit') delete out.negate;
  return out;
}

type SetFn = <K extends keyof Form>(k: K, v: Form[K]) => void;

function SchemaTab({
  form,
  set,
  errors,
  campaignId,
}: {
  form: Form;
  set: SetFn;
  errors: Record<string, string>;
  campaignId: string;
}) {
  return (
    <>
      <Field label="Schema">
        <Segmented
          name="Schema"
          value={form.schema}
          onChange={(v) => set('schema', v)}
          options={[
            { value: 'landings_offers', label: 'Landing pages & offers' },
            { value: 'redirect', label: 'Redirect' },
            { value: 'action', label: 'Action' },
          ]}
        />
      </Field>
      {form.schema === 'landings_offers' && (
        <>
          <ShareList
            title="Landing pages"
            entity="landings"
            items={form.landings}
            onChange={(v) => set('landings', v)}
            error={errors.landings}
            extra={
              form.landings.length > 0 && (
                <div className="share-row muted">
                  <span className="grow">Without landing (straight to an offer)</span>
                  <ShareInput
                    value={form.direct_share}
                    onChange={(v) => set('direct_share', v)}
                    label="Without landing share"
                  />
                  <span className="share-pct">
                    {pct(form.direct_share, [...form.landings.map((l) => l.share), form.direct_share])}
                  </span>
                  <span className="share-del" />
                </div>
              )
            }
          />
          <Field label="Offer selection">
            <Segmented
              name="Offer selection"
              value={form.offer_select}
              onChange={(v) => set('offer_select', v)}
              options={[
                { value: 'after_click', label: 'After click' },
                { value: 'before_click', label: 'Before click' },
              ]}
            />
          </Field>
          <ShareList
            title="Offers"
            entity="offers"
            items={form.offers}
            onChange={(v) => set('offers', v)}
            error={errors.offers}
          />
        </>
      )}
      {form.schema === 'redirect' && (
        <>
          <Field
            label="URL"
            error={errors.redirect_url}
            hint="Macros like {subid}, {country}, {keyword} are filled in on each click."
          >
            <Input
              value={form.redirect_url}
              onChange={(e) => set('redirect_url', e.target.value)}
              placeholder="https://example.com/?click={subid}"
            />
          </Field>
          <Field label="Redirect type">
            <Select value={form.redirect_type} onChange={(e) => set('redirect_type', e.target.value)}>
              {REDIRECT_TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
        </>
      )}
      {form.schema === 'action' && (
        <>
          <Field label="Action" error={errors.action}>
            <Select value={form.action} onChange={(e) => set('action', e.target.value)}>
              {ACTIONS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          {form.action === 'send_to_campaign' && (
            <Field label="Campaign" error={errors.action_payload}>
              <EntityPicker
                entity="campaigns"
                ariaLabel="Target campaign"
                value={form.action_payload || null}
                onChange={(v) => set('action_payload', v ?? '')}
                exclude={campaignId}
              />
            </Field>
          )}
          {(form.action === 'show_text' || form.action === 'show_html') && (
            <Field label={form.action === 'show_text' ? 'Text' : 'HTML'} error={errors.action_payload}>
              <Textarea
                rows={8}
                value={form.action_payload}
                onChange={(e) => set('action_payload', e.target.value)}
              />
            </Field>
          )}
        </>
      )}
    </>
  );
}

const pct = (v: number, all: number[]) => {
  const total = all.reduce((s, x) => s + Math.max(0, x), 0);
  return total > 0 ? `${Math.round((Math.max(0, v) / total) * 100)}%` : '0%';
};

function ShareInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
}) {
  return (
    <input
      className="input input-sm share-input"
      type="number"
      min={0}
      max={10000}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
    />
  );
}

function ShareList({
  title,
  entity,
  items,
  onChange,
  error,
  extra,
}: {
  title: string;
  entity: 'landings' | 'offers';
  items: Share[];
  onChange: (v: Share[]) => void;
  error?: string;
  extra?: React.ReactNode;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const all = items.map((i) => i.share);
  return (
    <div className="share-list">
      <div className="share-head">
        <span className="field-label">{title}</span>
        <button
          type="button"
          className="link small"
          onClick={() => onChange(items.map((i) => ({ ...i, share: 100 })))}
          disabled={items.length < 2}
        >
          Equalize
        </button>
      </div>
      {items.length === 0 && (
        <div className="muted small share-empty">
          {entity === 'landings' ? 'No landing pages: visitors go straight to an offer.' : 'No offers yet.'}
        </div>
      )}
      {items.map((it, i) => (
        <div key={it.id} className={`share-row ${it.state === 'disabled' ? 'is-off' : ''}`}>
          <Toggle
            checked={it.state === 'active'}
            onChange={(v) =>
              onChange(items.map((x, j) => (j === i ? { ...x, state: v ? 'active' : 'disabled' } : x)))
            }
          />
          <span className="grow">
            <span className="muted">[{it.id}]</span> {it.name ?? `#${it.id}`}
          </span>
          <ShareInput
            value={it.share}
            label={`${it.name ?? it.id} share`}
            onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, share: v } : x)))}
          />
          <span className="share-pct">{pct(it.share, all)}</span>
          <button
            type="button"
            className="icon-btn tiny share-del"
            aria-label={`Remove ${it.name ?? it.id}`}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {extra}
      <div className="share-add">
        <EntityPicker
          entity={entity}
          ariaLabel={`Add ${title.toLowerCase()}`}
          value={adding}
          onChange={async (id) => {
            if (!id || items.some((x) => x.id === id)) return setAdding(null);
            const opt = await api<{ items: { id: string; name: string }[] }>(
              `/${entity}/options?ids=${id}`,
            ).catch(() => ({ items: [] }));
            onChange([...items, { id, name: opt.items[0]?.name, share: 100, state: 'active' }]);
            setAdding(null);
          }}
        />
      </div>
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}

function FiltersTab({ form, set, error }: { form: Form; set: SetFn; error?: string }) {
  const upd = (i: number, f: FilterDef) =>
    set(
      'filters',
      form.filters.map((x, j) => (j === i ? f : x)),
    );
  return (
    <>
      <div className="filters-head">
        <Segmented
          name="Filter mode"
          value={form.filter_mode}
          onChange={(v) => set('filter_mode', v)}
          options={[
            { value: 'and', label: 'AND (all must match)' },
            { value: 'or', label: 'OR (any can match)' },
          ]}
        />
        <select
          className="input"
          aria-label="Add filter"
          value=""
          onChange={(e) => e.target.value && set('filters', [...form.filters, newFilter(e.target.value)])}
        >
          <option value="">+ Add filter…</option>
          {FILTER_TYPES.map((t) => (
            <option key={t.type} value={t.type}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      {error && <div className="field-error">{error}</div>}
      {form.filters.length === 0 && <p className="muted">No filters: every visitor matches this flow.</p>}
      {form.filters.map((f, i) => (
        <FilterRow
          key={i}
          f={f}
          onChange={(v) => upd(i, v)}
          onRemove={() =>
            set(
              'filters',
              form.filters.filter((_, j) => j !== i),
            )
          }
        />
      ))}
    </>
  );
}

/** Adds Black and White lists to a filter: IP lists for the IP filter, value lists elsewhere. */
function ListPicker({ f, onChange }: { f: FilterDef; onChange: (f: FilterDef) => void }) {
  const lists = useBwLists();
  const kind = f.type === 'ip' ? 'ip' : 'value';
  const options = (lists.data ?? [])
    .filter((l) => l.kind === kind)
    .map((l) => ({ id: l.id, name: `${l.name} (${l.items})` }));
  if (!options.length && !f.lists?.length) return null;
  return (
    <div className="inline-form">
      <span className="muted small">Plus lists</span>
      <MultiSelect
        ariaLabel="Black and White lists"
        allLabel="No list"
        value={f.lists ?? []}
        onChange={(v) => onChange({ ...f, lists: v.length ? v : undefined })}
        options={options}
        width={260}
      />
    </div>
  );
}

/** Adds geo profiles (named country sets) to a Country filter. */
function ProfilePicker({ f, onChange }: { f: FilterDef; onChange: (f: FilterDef) => void }) {
  const profiles = useGeoProfiles();
  const options = (profiles.data ?? []).map((p) => ({ id: p.id, name: `${p.name} (${p.countries.length})` }));
  if (!options.length && !f.geo_profile_ids?.length) return null;
  return (
    <div className="inline-form">
      <span className="muted small">Plus geo profiles</span>
      <MultiSelect
        ariaLabel="Geo profiles"
        allLabel="No profile"
        value={f.geo_profile_ids ?? []}
        onChange={(v) => onChange({ ...f, geo_profile_ids: v.length ? v : undefined })}
        options={options}
        width={260}
      />
    </div>
  );
}

function FilterRow({
  f,
  onChange,
  onRemove,
}: {
  f: FilterDef;
  onChange: (f: FilterDef) => void;
  onRemove: () => void;
}) {
  const t = filterType(f.type);
  const lines = (f.values ?? []).join('\n');
  return (
    <div className="filter-row">
      <div className="filter-row-head">
        <strong>{t?.label ?? f.type}</strong>
        {f.type !== 'limit' && (
          <Segmented
            name={`${t?.label} condition`}
            value={f.negate ? 'not' : 'is'}
            onChange={(v) => onChange({ ...f, negate: v === 'not' })}
            options={[
              { value: 'is', label: 'IS' },
              { value: 'not', label: 'IS NOT' },
            ]}
          />
        )}
        <span className="grow" />
        <button
          type="button"
          className="icon-btn tiny"
          aria-label={`Remove ${t?.label} filter`}
          onClick={onRemove}
        >
          <Trash2 size={14} />
        </button>
      </div>
      {t?.kind === 'list' && (
        <Textarea
          rows={3}
          aria-label={`${t.label} values`}
          placeholder={t.hint ?? 'One value per line'}
          value={lines}
          onChange={(e) => onChange({ ...f, values: e.target.value.split('\n') })}
        />
      )}
      {t?.kind === 'list' && f.type !== 'device_model' && <ListPicker f={f} onChange={onChange} />}
      {t?.kind === 'country' && (
        <CountrySelect value={f.values ?? []} onChange={(v) => onChange({ ...f, values: v })} />
      )}
      {t?.kind === 'country' && <ProfilePicker f={f} onChange={onChange} />}
      {t?.kind === 'choice' && (
        <div className="choice-chips">
          {t.choices!.map((c) => {
            const on = (f.values ?? []).includes(c);
            return (
              <Checkbox
                key={c}
                checked={on}
                onChange={(v) =>
                  onChange({
                    ...f,
                    values: v ? [...(f.values ?? []), c] : (f.values ?? []).filter((x) => x !== c),
                  })
                }
              >
                {c}
              </Checkbox>
            );
          })}
        </div>
      )}
      {t?.kind === 'version' && (
        <div className="inline-form">
          <select
            className="input"
            aria-label="Comparison"
            value={f.op ?? '>='}
            onChange={(e) => onChange({ ...f, op: e.target.value as FilterDef['op'] })}
          >
            {['>=', '>', '=', '<', '<='].map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <input
            className="input"
            aria-label="Version"
            placeholder="e.g. 17.1"
            value={f.version ?? ''}
            onChange={(e) => onChange({ ...f, version: e.target.value })}
          />
        </div>
      )}
      {t?.kind === 'sub_id' && (
        <>
          <div className="inline-form">
            <span className="muted">Sub ID</span>
            <select
              className="input"
              aria-label="Sub ID number"
              value={f.index ?? 1}
              onChange={(e) => onChange({ ...f, index: Number(e.target.value) })}
            >
              {Array.from({ length: 30 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </div>
          <Textarea
            rows={2}
            aria-label="Sub ID values"
            placeholder="Masks, /regex/, @empty; one per line"
            value={lines}
            onChange={(e) => onChange({ ...f, values: e.target.value.split('\n') })}
          />
          <ListPicker f={f} onChange={onChange} />
        </>
      )}
      {t?.kind === 'parameter' && (
        <>
          <input
            className="input"
            aria-label="Parameter name"
            placeholder="Parameter name, e.g. gclid"
            value={f.name ?? ''}
            onChange={(e) => onChange({ ...f, name: e.target.value })}
          />
          <Textarea
            rows={2}
            aria-label="Parameter values"
            placeholder="Exact values or @empty; one per line"
            value={lines}
            onChange={(e) => onChange({ ...f, values: e.target.value.split('\n') })}
          />
        </>
      )}
      {t?.kind === 'uniqueness' && (
        <Segmented
          name="Uniqueness scope"
          value={f.scope ?? 'campaign'}
          onChange={(v) => onChange({ ...f, scope: v })}
          options={[
            { value: 'flow', label: 'Flow' },
            { value: 'campaign', label: 'Campaign' },
            { value: 'global', label: 'Global' },
          ]}
        />
      )}
      {t?.kind === 'date' && (
        <div className="inline-form wrap">
          <input
            className="input"
            type="datetime-local"
            aria-label="From"
            value={(f.from ?? '').replace(' ', 'T')}
            onChange={(e) => onChange({ ...f, from: e.target.value.replace('T', ' ') })}
          />
          <span className="muted">to</span>
          <input
            className="input"
            type="datetime-local"
            aria-label="To"
            value={(f.to ?? '').replace(' ', 'T')}
            onChange={(e) => onChange({ ...f, to: e.target.value.replace('T', ' ') })}
          />
          <TzSelect value={f.tz ?? 'UTC'} onChange={(tz) => onChange({ ...f, tz })} />
        </div>
      )}
      {t?.kind === 'timetable' && <Timetable f={f} onChange={onChange} />}
      {t?.kind === 'limit' && (
        <div className="inline-form">
          <input
            className="input"
            type="number"
            min={1}
            aria-label="Maximum clicks"
            value={f.max ?? 0}
            onChange={(e) => onChange({ ...f, max: Math.max(1, Number(e.target.value) || 1) })}
          />
          <span className="muted">clicks per</span>
          <select
            className="input"
            aria-label="Period"
            value={f.period ?? 'day'}
            onChange={(e) => onChange({ ...f, period: e.target.value as FilterDef['period'] })}
          >
            <option value="hour">hour</option>
            <option value="day">day</option>
            <option value="total">all time</option>
          </select>
        </div>
      )}
      {t?.hint && t.kind !== 'list' && <span className="field-hint">{t.hint}</span>}
    </div>
  );
}

function TzSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className="input" aria-label="Time zone" value={value} onChange={(e) => onChange(e.target.value)}>
      {TIMEZONES.map((z) => (
        <option key={z}>{z}</option>
      ))}
    </select>
  );
}

/** Weekday × hour grid; each day holds one hour range. */
function Timetable({ f, onChange }: { f: FilterDef; onChange: (f: FilterDef) => void }) {
  const sched = f.schedule ?? {};
  const setDay = (d: string, r: [number, number][] | null) => {
    const n = { ...sched };
    if (r) n[d] = r;
    else delete n[d];
    onChange({ ...f, schedule: n });
  };
  return (
    <div className="timetable">
      <TzSelect value={f.tz ?? 'UTC'} onChange={(tz) => onChange({ ...f, tz })} />
      {DAYS.map((d) => {
        const r = sched[d]?.[0];
        return (
          <div key={d} className="inline-form">
            <Checkbox checked={!!r} onChange={(v) => setDay(d, v ? [[9, 18]] : null)}>
              <span className="tt-day">{d}</span>
            </Checkbox>
            {r && (
              <>
                <input
                  className="input input-sm"
                  type="number"
                  min={0}
                  max={23}
                  aria-label={`${d} from hour`}
                  value={r[0]}
                  onChange={(e) => setDay(d, [[Number(e.target.value), r[1]]])}
                />
                <span className="muted">to</span>
                <input
                  className="input input-sm"
                  type="number"
                  min={1}
                  max={24}
                  aria-label={`${d} to hour`}
                  value={r[1]}
                  onChange={(e) => setDay(d, [[r[0], Number(e.target.value)]])}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function AddFlowButton({ onAdd }: { onAdd: (t: Flow['type']) => void }) {
  return (
    <div className="split-btn">
      <Button variant="primary" onClick={() => onAdd('regular')}>
        <Plus size={15} /> Create flow
      </Button>
      <select
        className="input split-select"
        aria-label="Create flow of type"
        value=""
        onChange={(e) => e.target.value && onAdd(e.target.value as Flow['type'])}
      >
        <option value="">▾</option>
        <option value="forced">Forced</option>
        <option value="regular">Regular</option>
        <option value="default">Default</option>
      </select>
    </div>
  );
}
