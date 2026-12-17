import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  FileText,
  MoreHorizontal,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, fieldErrors, type Entity } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { CampaignIntegrations } from '../integrations/CampaignIntegrations';
import { CampaignAdsetRules } from '../adset-rules/CampaignAdsetRules';
import {
  Checkbox,
  CodeTabs,
  CopyButton,
  CopyField,
  Segmented,
  Tabs,
  Textarea,
  Toggle,
} from '../../components/controls';
import { Button, Field, Input, Select, Spinner } from '../../components/ui';
import { canCreate, canEdit } from '../../grid/EntityListPage';
import { appName } from '../../lib/branding';
import { toast } from '../../lib/toast';
import { EntityPicker, GroupPicker } from '../catalogue/common';
import { ParametersTable, type ParamDef } from '../catalogue/TrafficSources';
import { useUiSettings } from '../settings/uiSettings';
import { StatusChecks, StatusMapInput } from '../settings/statuses';
import { FlowsPane } from './FlowsPane';
import { SplitPane } from '../../components/SplitPane';
import { TrafficLogDrawer } from './TrafficLogDrawer';

type Tab = 'general' | 'tracking' | 'integrations' | 'adset_rules' | 'parameters' | 's2s' | 'notes';
const TABS: { key: Tab; label: string }[] = [
  { key: 'general', label: 'General' },
  { key: 'tracking', label: 'Tracking' },
  { key: 'integrations', label: 'Integrations' },
  { key: 'adset_rules', label: 'Ad set rules' },
  { key: 'parameters', label: 'Parameters' },
  { key: 's2s', label: 'S2S postbacks' },
  { key: 'notes', label: 'Notes' },
];

const COST_MODELS = [
  ['cpc', 'CPC'],
  ['cpuc', 'CPuC'],
  ['cpm', 'CPM'],
  ['cpa', 'CPA'],
  ['cps', 'CPS'],
  ['revshare', 'RevShare'],
  ['auto', 'Auto (cost from URL)'],
  ['none', 'Do not track'],
] as const;

interface Form {
  name: string;
  alias: string;
  domain_id: string | null;
  group_id: string | null;
  source_id: string | null;
  rotation: 'position' | 'weight';
  bind_mode: 'off' | 'flows' | 'flows_landings' | 'flows_landings_offers';
  cost_model: string;
  cost_value: string;
  cost_currency: string;
  cost_from_param: boolean;
  traffic_loss: string;
  uniq_method: 'ip' | 'ip_ua' | 'param';
  uniq_param: string;
  uniq_use_cookies: boolean;
  uniq_ttl_hours: string;
  tracking_method: 'redirect' | 'js_script' | 'server_client';
  code_settings: { send_se_referrer: boolean; title_as_keyword: boolean; send_query: boolean };
  parameters: Record<string, ParamDef>;
  notes: string;
  state: 'active' | 'disabled';
}

const empty: Form = {
  name: '',
  alias: '',
  domain_id: null,
  group_id: null,
  source_id: null,
  rotation: 'position',
  bind_mode: 'off',
  cost_model: 'cpc',
  cost_value: '0',
  cost_currency: 'USD',
  cost_from_param: false,
  traffic_loss: '0',
  uniq_method: 'ip_ua',
  uniq_param: '',
  uniq_use_cookies: true,
  uniq_ttl_hours: '24',
  tracking_method: 'redirect',
  code_settings: { send_se_referrer: true, title_as_keyword: false, send_query: true },
  parameters: {},
  notes: '',
  state: 'active',
};

type Campaign = Entity &
  Partial<Record<keyof Form, unknown>> & { api_token?: string; updated_at?: string; postbacks?: Postback[] };
interface Postback {
  id: string;
  url: string;
  method: 'GET' | 'POST';
  statuses: string[];
  state: string;
}

const fromCampaign = (c: Campaign): Form => ({
  name: c.name,
  alias: String(c.alias ?? ''),
  domain_id: (c.domain_id as string) ?? null,
  group_id: (c.group_id as string) ?? null,
  source_id: (c.source_id as string) ?? null,
  rotation: (c.rotation as Form['rotation']) ?? 'position',
  bind_mode: (c.bind_mode as Form['bind_mode']) ?? 'off',
  cost_model: String(c.cost_model ?? 'cpc'),
  cost_value: String(Number(c.cost_value ?? 0)),
  cost_currency: String(c.cost_currency ?? 'USD').trim(),
  cost_from_param: !!c.cost_from_param,
  traffic_loss: String(Number(c.traffic_loss ?? 0)),
  uniq_method: (c.uniq_method as Form['uniq_method']) ?? 'ip_ua',
  uniq_param: String(c.uniq_param ?? ''),
  uniq_use_cookies: c.uniq_use_cookies !== false,
  uniq_ttl_hours: String(c.uniq_ttl_hours ?? 24),
  tracking_method: (c.tracking_method as Form['tracking_method']) ?? 'redirect',
  code_settings: (c.code_settings as Form['code_settings']) ?? empty.code_settings,
  parameters: (c.parameters as Record<string, ParamDef>) ?? {},
  notes: String(c.notes ?? ''),
  state: c.state,
});

function toBody(f: Form) {
  return {
    name: f.name.trim(),
    alias: f.alias.trim() || null,
    domain_id: f.domain_id,
    group_id: f.group_id,
    source_id: f.source_id,
    rotation: f.rotation,
    bind_mode: f.rotation === 'weight' ? f.bind_mode : 'off',
    cost_model: f.cost_model,
    cost_value: f.cost_value.trim() || '0',
    cost_currency: f.cost_currency,
    cost_from_param: f.cost_from_param,
    traffic_loss: Number(f.traffic_loss) || 0,
    uniq_method: f.uniq_method,
    uniq_param: f.uniq_method === 'param' ? f.uniq_param.trim() || null : null,
    uniq_use_cookies: f.uniq_use_cookies,
    uniq_ttl_hours: Math.min(8760, Math.max(1, Math.round(Number(f.uniq_ttl_hours) || 24))),
    tracking_method: f.tracking_method,
    code_settings: f.code_settings,
    parameters: f.parameters,
    notes: f.notes || null,
    state: f.state,
  };
}

function ago(iso: string | undefined): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'Saved just now';
  if (s < 3600) return `Saved ${Math.round(s / 60)} min ago`;
  if (s < 86400) return `Saved ${Math.round(s / 3600)} h ago`;
  return `Saved ${Math.round(s / 86400)} days ago`;
}

/** Full-page campaign editor (docs/AFT-UI-spec.md §4.3, §8.3). */
export function CampaignEditorPage() {
  const { id, tab: tabParam } = useParams();
  const isNew = !id || id === 'new';
  const nav = useNavigate();
  const me = useCurrentUser();
  const qc = useQueryClient();
  const tab = (TABS.some((t) => t.key === tabParam) ? tabParam : 'general') as Tab;
  const setTab = (t: Tab) => nav(`/campaigns/${isNew ? 'new' : id}/${t}`, { replace: true });
  const editable = isNew ? canCreate(me, 'campaigns') : canEdit(me, 'campaigns');

  const loaded = useQuery({
    queryKey: ['campaigns', 'one', id],
    queryFn: () => api<Campaign>(`/campaigns/${id}`),
    enabled: !isNew,
  });
  const [form, setForm] = useState<Form>(empty);
  const [base, setBase] = useState<string>(JSON.stringify(empty));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (loaded.data) {
      const f = fromCampaign(loaded.data);
      setForm(f);
      setBase(JSON.stringify(f));
    }
  }, [loaded.data]);

  // New campaigns start from the source's parameters once a source is picked.
  const source = useQuery({
    queryKey: ['traffic-sources', 'one', form.source_id ?? ''],
    queryFn: () => api<Entity>(`/traffic-sources/${form.source_id}`),
    enabled: !!form.source_id,
  });
  const templates = useQuery({
    queryKey: ['templates', 'traffic-sources'],
    queryFn: () =>
      api<{ fixed_params: { key: string; label: string }[]; sub_id_count: number }>(
        '/templates/traffic-sources',
      ),
    staleTime: Infinity,
  });
  const links = useQuery({
    queryKey: ['campaigns', 'links', id, loaded.data?.updated_at],
    queryFn: () =>
      api<{
        campaign_url: string;
        campaign_url_with_params: string;
        url_query: string;
        js_script: string;
        click_api: string;
      }>(`/campaigns/${id}/links`),
    enabled: !isNew && !!loaded.data,
  });

  const savedName = isNew ? '' : (loaded.data?.name ?? '');
  useEffect(() => {
    document.title = `${savedName ? `Campaign: ${savedName}` : 'New campaign'} \u00b7 ${appName()}`;
  }, [savedName]);

  const dirty = JSON.stringify(form) !== base;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k as string]) setErrors((e) => ({ ...e, [k]: '' }));
  };

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async (opts: { auto?: boolean } = {}) => {
    if (!form.name.trim()) {
      if (opts.auto) return;
      setTab('general');
      return setErrors({ name: 'Required' });
    }
    setSaving(true);
    setErrors({});
    try {
      const saved = await api<Campaign>(isNew ? '/campaigns' : `/campaigns/${id}`, {
        method: isNew ? 'POST' : 'PATCH',
        body: toBody(form),
      });
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      if (!opts.auto) toast.success(isNew ? 'Campaign created' : 'Campaign saved');
      if (isNew) nav(`/campaigns/${saved.id}/general`, { replace: true });
      else {
        const f = fromCampaign(saved);
        setForm(f);
        setBase(JSON.stringify(f));
      }
    } catch (e) {
      const fe = fieldErrors(e);
      setErrors(fe);
      if (fe.parameters) setTab('parameters');
      else if (Object.keys(fe).length) setTab('general');
      toast.error(errorText(e, 'Could not save the campaign'));
    } finally {
      setSaving(false);
    }
  };

  // Settings → Main → "Enable campaign autosave": save an existing campaign 3 s after the last change.
  const uiSettings = useUiSettings();
  const autosave = uiSettings.data?.campaign_autosave === true && !isNew && editable;
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!autosave || !dirty || saving) return;
    const t = setTimeout(() => void saveRef.current({ auto: true }), 3000);
    return () => clearTimeout(t);
  }, [autosave, dirty, saving, form]);

  const menuAction = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      void qc.invalidateQueries({ queryKey: ['flows', id] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const sourceParams = (source.data?.parameters as Record<string, ParamDef>) ?? {};
  const mergedParams = useMemo(
    () => ({ ...sourceParams, ...form.parameters }),
    [sourceParams, form.parameters],
  );

  if (!isNew && loaded.isLoading) return <Spinner />;
  if (!isNew && loaded.error)
    return <div className="page-error">{errorText(loaded.error, 'Campaign not found')}</div>;

  return (
    <div className="campaign-editor">
      <header className="ce-header">
        <button
          className="icon-btn"
          aria-label="Back to campaigns"
          title="Campaigns"
          onClick={() => nav('/campaigns')}
        >
          <ChevronLeft size={18} />
        </button>
        <div className="ce-name">
          <span className={`status-dot ${form.state}`} aria-label={form.state} />
          <input
            className="input"
            aria-label="Campaign name"
            placeholder="Campaign name"
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            disabled={!editable}
          />
        </div>
        {errors.name && <span className="field-error">{errors.name}</span>}
        <span className="muted small">
          {dirty ? 'Unsaved changes' : isNew ? '' : ago(loaded.data?.updated_at)}
        </span>
        <span className="grow" />
        {links.data && <CopyButton text={links.data.campaign_url_with_params} />}
        {!isNew && (
          <Button onClick={() => setLogOpen(true)}>
            <FileText size={15} /> Log
          </Button>
        )}
        {editable && (
          <Button variant="primary" onClick={() => void save()} disabled={saving || (!dirty && !isNew)}>
            {saving ? 'Saving…' : isNew ? 'Create' : 'Save'}
          </Button>
        )}
        {!isNew && editable && (
          <Menu.Root>
            <Menu.Trigger asChild>
              <button className="icon-btn" aria-label="Campaign actions">
                <MoreHorizontal size={18} />
              </button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="menu" align="end" sideOffset={4}>
                <Menu.Item
                  className="menu-item"
                  onSelect={() =>
                    void menuAction(async () => {
                      const c = await api<Entity>(`/campaigns/${id}/clone`, { method: 'POST' });
                      nav(`/campaigns/${c.id}/general`);
                    }, 'Campaign cloned')
                  }
                >
                  <Copy size={15} /> Clone
                </Menu.Item>
                <Menu.Item
                  className="menu-item"
                  onSelect={() =>
                    void menuAction(async () => {
                      const data = await api(`/campaigns/${id}/flows/export`);
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(
                        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
                      );
                      a.download = `flows-${form.alias || id}.json`;
                      a.click();
                    }, 'Flows exported')
                  }
                >
                  <Download size={15} /> Export flows
                </Menu.Item>
                <Menu.Item className="menu-item" onSelect={() => importRef.current?.click()}>
                  <Upload size={15} /> Import flows
                </Menu.Item>
                <Menu.Item
                  className="menu-item"
                  onSelect={() =>
                    confirm('Delete all statistics and clicks of this campaign?') &&
                    void menuAction(
                      () => api(`/campaigns/${id}/reset-stats`, { method: 'POST', body: {} }),
                      'Statistics cleaned',
                    )
                  }
                >
                  <Eraser size={15} /> Clean statistics
                </Menu.Item>
                <Menu.Separator className="menu-sep" />
                <Menu.Item
                  className="menu-item danger"
                  onSelect={() =>
                    confirm(`Move "${form.name}" to the archive?`) &&
                    void menuAction(async () => {
                      await api(`/campaigns/${id}`, { method: 'DELETE' });
                      nav('/campaigns');
                    }, 'Moved to archive')
                  }
                >
                  <Trash2 size={15} /> Archive
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        )}
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const data = JSON.parse(await file.text()) as { flows?: unknown[] };
              await menuAction(
                () =>
                  api(`/campaigns/${id}/flows/import`, { method: 'POST', body: { flows: data.flows ?? [] } }),
                'Flows imported',
              );
            } catch {
              toast.error('This file is not a flow export');
            }
          }}
        />
      </header>

      <SplitPane
        className="ce-body"
        storageKey="campaign-editor"
        label="Resize campaign details and flows"
        defaultSize={480}
        minSize={320}
        minSecond={420}
        collapsed={collapsed}
        collapsedSize={36}
        first={
          <aside className="ce-left" aria-label="Campaign settings">
            <button
              className="icon-btn ce-collapse"
              aria-label={collapsed ? 'Show settings' : 'Hide settings'}
              title={collapsed ? 'Show settings' : 'Hide settings'}
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
            {!collapsed && (
              <>
                <Tabs<Tab>
                  value={tab}
                  onChange={setTab}
                  tabs={TABS.map((t) => ({
                    ...t,
                    badge:
                      t.key === 'general' && Object.values(errors).some(Boolean) ? (
                        <span className="dot-err" />
                      ) : null,
                  }))}
                />
                <fieldset className="plain-fieldset tab-body" disabled={!editable}>
                  {tab === 'general' && (
                    <GeneralTab
                      form={form}
                      set={set}
                      errors={errors}
                      me={me}
                      token={loaded.data?.api_token as string | undefined}
                      id={isNew ? null : id!}
                      onToken={() => void loaded.refetch()}
                    />
                  )}
                  {tab === 'tracking' && (
                    <TrackingTab form={form} set={set} links={links.data} isNew={isNew} />
                  )}
                  {tab === 'integrations' && (
                    <CampaignIntegrations
                      campaignId={isNew ? null : id!}
                      isAdmin={me.user.role === 'admin'}
                    />
                  )}
                  {tab === 'adset_rules' && (
                    <CampaignAdsetRules campaignId={isNew ? null : id!} isAdmin={me.user.role === 'admin'} />
                  )}
                  {tab === 'parameters' && templates.data && (
                    <>
                      <p className="muted small">
                        Taken from the traffic source; change a row here to override it for this campaign
                        only.
                      </p>
                      <ParametersTable
                        value={mergedParams}
                        onChange={(v) => {
                          const own: Record<string, ParamDef> = {};
                          for (const [k, p] of Object.entries(v))
                            if (JSON.stringify(p) !== JSON.stringify(sourceParams[k])) own[k] = p;
                          set('parameters', own);
                        }}
                        fixed={templates.data.fixed_params}
                        subIds={templates.data.sub_id_count}
                      />
                    </>
                  )}
                  {tab === 's2s' &&
                    (isNew ? (
                      <p className="muted">Save the campaign first.</p>
                    ) : (
                      <PostbacksTab
                        campaignId={id!}
                        items={loaded.data?.postbacks ?? []}
                        onChange={() => void loaded.refetch()}
                      />
                    ))}
                  {tab === 'notes' && (
                    <Textarea
                      rows={14}
                      aria-label="Notes"
                      value={form.notes}
                      onChange={(e) => set('notes', e.target.value)}
                    />
                  )}
                </fieldset>
              </>
            )}
          </aside>
        }
        second={
          <div className="ce-right">
            {isNew ? (
              <div className="empty-flows">
                <p>Create the campaign to start adding flows.</p>
              </div>
            ) : (
              <FlowsPane
                campaignId={id!}
                rotation={(loaded.data?.rotation as Form['rotation']) ?? 'position'}
                tz={me.user.timezone}
                editable={canEdit(me, 'campaigns')}
              />
            )}
          </div>
        }
      />
      {logOpen && !isNew && <TrafficLogDrawer campaignId={id!} onClose={() => setLogOpen(false)} />}
    </div>
  );
}

type SetFn = <K extends keyof Form>(k: K, v: Form[K]) => void;

function GeneralTab({
  form,
  set,
  errors,
  me,
  token,
  id,
  onToken,
}: {
  form: Form;
  set: SetFn;
  errors: Record<string, string>;
  me: ReturnType<typeof useCurrentUser>;
  token?: string;
  id: string | null;
  onToken: () => void;
}) {
  const [aliasState, setAliasState] = useState<string | null>(null);
  const domains = useQuery({
    queryKey: ['domains', 'options'],
    queryFn: () =>
      api<{ items: { id: string; name: string; status: string }[] }>('/domains/options').then((r) => r.items),
    staleTime: 30_000,
  });
  useEffect(() => {
    if (!form.alias) return setAliasState(null);
    const t = setTimeout(async () => {
      const r = await api<{ available: boolean; reason: string | null }>(
        `/campaigns/check-alias?alias=${encodeURIComponent(form.alias)}${id ? `&id=${id}` : ''}`,
      ).catch(() => null);
      setAliasState(r && !r.available ? r.reason : null);
    }, 350);
    return () => clearTimeout(t);
  }, [form.alias, id]);

  return (
    <>
      <div className="form-grid">
        <Field label="Domain" hint="Empty uses the tracker's own address. Add domains on the Domains page.">
          <Select value={form.domain_id ?? ''} onChange={(e) => set('domain_id', e.target.value || null)}>
            <option value="">Server address (default)</option>
            {domains.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
                {d.status === 'ok' ? '' : ` (${d.status.replace('_', ' ')})`}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Alias"
          error={errors.alias || aliasState || undefined}
          hint="Campaign URL is https://domain/alias"
        >
          <Input
            value={form.alias}
            placeholder="Generated on save"
            onChange={(e) => set('alias', e.target.value)}
          />
        </Field>
      </div>
      <div className="form-grid">
        <Field label="Group" error={errors.group_id}>
          <GroupPicker
            kind="campaign"
            value={form.group_id}
            onChange={(v) => set('group_id', v)}
            canCreate={canCreate(me, 'campaigns')}
          />
        </Field>
        <Field label="Traffic source" error={errors.source_id}>
          <EntityPicker
            entity="traffic-sources"
            ariaLabel="Traffic source"
            value={form.source_id}
            onChange={(v) => set('source_id', v)}
          />
        </Field>
      </div>
      <Field label="Flow rotation">
        <Segmented
          name="Flow rotation"
          value={form.rotation}
          onChange={(v) => set('rotation', v)}
          options={[
            { value: 'position', label: 'Position-based' },
            { value: 'weight', label: 'Weight-based' },
          ]}
        />
      </Field>
      {form.rotation === 'weight' && (
        <Field
          label="Bind visitors"
          error={errors.bind_mode}
          hint="Repeat visitors see the same flow, landing and offer for the uniqueness period."
        >
          <Select
            value={form.bind_mode}
            onChange={(e) => set('bind_mode', e.target.value as Form['bind_mode'])}
          >
            <option value="off">Disabled</option>
            <option value="flows">Flows</option>
            <option value="flows_landings">Flows and landing pages</option>
            <option value="flows_landings_offers">Flows, landing pages and offers</option>
          </Select>
        </Field>
      )}
      <div className="form-grid">
        <Field label="Cost model">
          <Select value={form.cost_model} onChange={(e) => set('cost_model', e.target.value)}>
            {COST_MODELS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {!['auto', 'none'].includes(form.cost_model) && (
          <Field label="Cost" error={errors.cost_value}>
            <div className="inline-form">
              <Input
                type="number"
                min={0}
                step="0.0001"
                value={form.cost_value}
                onChange={(e) => set('cost_value', e.target.value)}
              />
              <select
                className="input"
                aria-label="Cost currency"
                value={form.cost_currency}
                onChange={(e) => set('cost_currency', e.target.value)}
              >
                {['USD', 'EUR', 'GBP', 'INR', 'RUB', 'BRL', 'CAD', 'AUD'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
          </Field>
        )}
      </div>
      {['cpc', 'cpuc'].includes(form.cost_model) && (
        <div className="form-grid">
          <Checkbox checked={form.cost_from_param} onChange={(v) => set('cost_from_param', v)}>
            From &lsquo;cost&rsquo; parameter
          </Checkbox>
          <Field
            label="Traffic loss, %"
            error={errors.traffic_loss}
            hint="CPC = original CPC / (1 − loss / 100)"
          >
            <Input
              type="number"
              min={0}
              max={99}
              value={form.traffic_loss}
              onChange={(e) => set('traffic_loss', e.target.value)}
            />
          </Field>
        </div>
      )}
      <Field label="Uniqueness" error={errors.uniq_param}>
        <div className="inline-form wrap">
          <select
            className="input"
            aria-label="Uniqueness method"
            value={form.uniq_method}
            onChange={(e) => set('uniq_method', e.target.value as Form['uniq_method'])}
          >
            <option value="ip_ua">IP with user agent</option>
            <option value="ip">IP only</option>
            <option value="param">Parameter</option>
          </select>
          {form.uniq_method === 'param' && (
            <input
              className="input"
              aria-label="Uniqueness parameter"
              placeholder="Parameter name"
              value={form.uniq_param}
              onChange={(e) => set('uniq_param', e.target.value)}
            />
          )}
          <Checkbox checked={form.uniq_use_cookies} onChange={(v) => set('uniq_use_cookies', v)}>
            Use cookies
          </Checkbox>
        </div>
      </Field>
      <div className="form-grid">
        <Field
          label="Uniqueness period, hours"
          error={errors.uniq_ttl_hours}
          hint="1 to 8760, counted from the first click"
        >
          <Input
            type="number"
            min={1}
            max={8760}
            value={form.uniq_ttl_hours}
            onChange={(e) => set('uniq_ttl_hours', e.target.value)}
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
      {token && (
        <Field label="API token" hint="Use this token for the Click API">
          <div className="inline-form">
            <CopyField value={token} />
            <Button
              type="button"
              onClick={async () => {
                if (!confirm('Generate a new token? The old one stops working.')) return;
                try {
                  await api(`/campaigns/${id}/regenerate-token`, { method: 'POST' });
                  onToken();
                } catch (e) {
                  toast.error(errorText(e));
                }
              }}
            >
              Regenerate
            </Button>
          </div>
        </Field>
      )}
    </>
  );
}

function TrackingTab({
  form,
  set,
  links,
  isNew,
}: {
  form: Form;
  set: SetFn;
  links?: {
    campaign_url: string;
    campaign_url_with_params: string;
    url_query: string;
    js_script: string;
    click_api: string;
    node_client?: string;
    php_client?: string;
  };
  isNew: boolean;
}) {
  if (isNew || !links) return <p className="muted">Save the campaign to get its links.</p>;
  return (
    <>
      <Field
        label="Campaign URL"
        hint="Paste this into the ad. Placeholders are filled in by the traffic source."
      >
        <CopyField value={links.campaign_url_with_params} />
      </Field>
      <Field label="Tracking method">
        <Select
          value={form.tracking_method}
          onChange={(e) => set('tracking_method', e.target.value as Form['tracking_method'])}
        >
          <option value="redirect">Redirect link</option>
          <option value="js_script">JS script</option>
          <option value="server_client">Server client / Click API</option>
        </Select>
      </Field>
      {form.tracking_method === 'redirect' ? (
        <>
          <Field label="URL query">
            <CopyField value={links.url_query || '(no parameters)'} />
          </Field>
          <p className="muted small">
            The ad points at the campaign URL; AFT picks a flow and redirects the visitor.
          </p>
        </>
      ) : (
        <>
          <CodeTabs
            snippets={
              form.tracking_method === 'js_script'
                ? [
                    { key: 'js', label: 'Code for your page', code: links.js_script },
                    {
                      key: 'links',
                      label: 'Links only',
                      code:
                        links.js_script.replace(' async>', ' data-mode="links" async>') +
                        '\n<a href="#" data-aft>Go to the offer</a>',
                    },
                  ]
                : [
                    { key: 'php', label: 'PHP', code: links.php_client ?? '' },
                    { key: 'node', label: 'Node.js', code: links.node_client ?? '' },
                    { key: 'api', label: 'Click API', code: links.click_api },
                  ]
            }
          />
          {form.tracking_method === 'js_script' && (
            <Field label="Code settings">
              <div className="stack">
                <Checkbox
                  checked={form.code_settings.send_se_referrer}
                  onChange={(v) => set('code_settings', { ...form.code_settings, send_se_referrer: v })}
                >
                  Send se_referrer
                </Checkbox>
                <Checkbox
                  checked={form.code_settings.title_as_keyword}
                  onChange={(v) => set('code_settings', { ...form.code_settings, title_as_keyword: v })}
                >
                  Use &lt;title&gt; as keyword
                </Checkbox>
                <Checkbox
                  checked={form.code_settings.send_query}
                  onChange={(v) => set('code_settings', { ...form.code_settings, send_query: v })}
                >
                  Send query parameters
                </Checkbox>
              </div>
            </Field>
          )}
          <p className="muted small">
            {form.tracking_method === 'js_script'
              ? 'Paste the code into your page’s <head>. AFT decides where each visitor goes; bots and visitors sent to a “do nothing” flow stay on your page.'
              : 'Your server asks AFT where each visitor goes. Keep the token secret. Client files are in the clients folder of the AFT repository.'}{' '}
            Use a domain whose status is OK.
          </p>
        </>
      )}
    </>
  );
}

function PostbacksTab({
  campaignId,
  items,
  onChange,
}: {
  campaignId: string;
  items: Postback[];
  onChange: () => void;
}) {
  const [draft, setDraft] = useState<{
    url: string;
    method: 'GET' | 'POST';
    statuses: string[];
    status_map: Record<string, string>;
  } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      onChange();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    }
  };
  return (
    <>
      {items.length === 0 && !draft && <p className="muted">There is no S2S postback yet.</p>}
      {items.map((p) => (
        <div key={p.id} className="postback-row">
          <span className="badge">{p.method}</span>
          <span className="mono small grow break">{p.url}</span>
          <span className="muted small">{p.statuses.join(', ')}</span>
          <button
            type="button"
            className="icon-btn tiny"
            aria-label="Delete postback"
            onClick={() =>
              confirm('Delete this postback?') &&
              void run(() => api(`/campaign-postbacks/${p.id}`, { method: 'DELETE' }), 'Postback deleted')
            }
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {draft ? (
        <div className="card">
          <Field
            label="URL"
            hint="Macros such as {subid}, {external_id}, {status}, {payout}, {tid}, {sub_id_1} are filled in when the conversion arrives."
          >
            <Input
              value={draft.url}
              onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              placeholder="https://example.com/postback?click={external_id}"
              autoFocus
            />
          </Field>
          <Field label="Method">
            <Segmented
              name="Postback method"
              value={draft.method}
              onChange={(v) => setDraft({ ...draft, method: v })}
              options={[
                { value: 'GET', label: 'GET' },
                { value: 'POST', label: 'POST' },
              ]}
            />
          </Field>
          <Field label="Statuses">
            <StatusChecks value={draft.statuses} onChange={(v) => setDraft({ ...draft, statuses: v })} />
          </Field>
          <Field label="Status names sent as {status}" hint="Optional, e.g. sale=Purchase">
            <StatusMapInput
              value={draft.status_map}
              onChange={(v) => setDraft({ ...draft, status_map: v })}
            />
          </Field>
          <div className="inline-form">
            <Button
              type="button"
              variant="primary"
              onClick={async () => {
                if (
                  await run(
                    () => api(`/campaigns/${campaignId}/postbacks`, { method: 'POST', body: draft }),
                    'Postback added',
                  )
                )
                  setDraft(null);
              }}
            >
              Add
            </Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          onClick={() => setDraft({ url: '', method: 'GET', statuses: ['sale'], status_map: {} })}
        >
          <Plus size={15} /> Add a postback
        </Button>
      )}
    </>
  );
}
