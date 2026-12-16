import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, DollarSign, PlugZap, RefreshCw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, fieldErrors, useOptions } from '../../api/entities';
import { Modal } from '../../components/Modal';
import { MultiSelect } from '../../components/MultiSelect';
import { Checkbox, Toggle } from '../../components/controls';
import { Button, Field, Input, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

export interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'event_map' | 'checkbox';
  secret?: boolean;
  required?: boolean;
  default?: string | number | boolean | Record<string, string>;
  hint?: string;
  placeholder?: string;
  for?: 'costs' | 'conversions' | 'dns';
}
export interface ProviderInfo {
  key: string;
  label: string;
  kinds: ('costs' | 'conversions' | 'dns')[];
  description: string;
  docs: string;
  fields: FieldDef[];
}
export interface Account {
  id: string;
  provider: string;
  name: string;
  campaign_ids: string[];
  campaigns: { id: string; name: string }[];
  settings: Record<string, unknown>;
  secrets_set: Record<string, boolean>;
  credentials_readable: boolean;
  use_proxy: boolean;
  state: 'active' | 'disabled';
  status: 'pending' | 'success' | 'error';
  last_error: string | null;
  last_run_at: string | null;
  last_success_at: string | null;
  next_update_at: string | null;
}
interface Overview {
  counts: Record<string, { accounts: number; errors: number }>;
  proxy_url: string;
  public_ips: string[];
}

const KIND_LABEL = { costs: 'Costs', conversions: 'Conversions', dns: 'DNS' };

export const useProviders = () =>
  useQuery({
    queryKey: ['integrations', 'providers'],
    queryFn: () => api<ProviderInfo[]>('/integrations/providers'),
    staleTime: Infinity,
  });

function when(iso: string | null): string {
  if (!iso) return '—';
  const ms = new Date(iso).getTime() - Date.now();
  const m = Math.round(Math.abs(ms) / 60_000);
  const txt =
    m < 1
      ? 'less than a minute'
      : m < 60
        ? `${m} min`
        : m < 1440
          ? `${Math.round(m / 60)} h`
          : `${Math.round(m / 1440)} d`;
  return ms >= 0 ? `in ${txt}` : `${txt} ago`;
}

export function StatusMark({ a }: { a: Pick<Account, 'status' | 'last_error' | 'state'> }) {
  if (a.state === 'disabled') return <span className="muted">Disabled</span>;
  if (a.status === 'success') return <span className="text-success">✓ Success</span>;
  if (a.status === 'error')
    return (
      <span className="text-danger" title={a.last_error ?? ''}>
        ⚠ Error
      </span>
    );
  return <span className="muted">Waiting</span>;
}

/** Integrations (UI spec §4.18): a card per platform, plus the proxy used by "Use proxy" accounts. */
export function IntegrationsPage() {
  const providers = useProviders();
  const q = useQuery({
    queryKey: ['integrations', 'overview'],
    queryFn: () => api<Overview>('/integrations'),
  });
  if (!providers.data || !q.data) return <Spinner />;
  return (
    <div className="page">
      <PageHeader title="Integrations" />
      <div className="integration-cards">
        {providers.data.map((p) => {
          const c = q.data.counts[p.key];
          return (
            <Link key={p.key} to={`/integrations/${p.key}`} className="integration-card">
              <div className="integration-card-head">
                <PlugZap size={18} aria-hidden />
                <strong>{p.label}</strong>
                {c?.errors ? <span className="badge badge-warn">{c.errors} failing</span> : null}
              </div>
              <p className="muted small">{p.description}</p>
              <div className="integration-card-foot small">
                {p.kinds.map((k) => (
                  <span key={k} className="badge">
                    {KIND_LABEL[k]}
                  </span>
                ))}
                <span className="muted">
                  {c?.accounts ? `${c.accounts} account${c.accounts === 1 ? '' : 's'}` : 'Not connected'}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
      <ProxyCard value={q.data.proxy_url} />
      <p className="muted small" style={{ marginTop: 16 }}>
        Missing a platform?{' '}
        <a
          href="https://github.com/sakshamdhyani/AFT/issues/new?title=Integration%20request"
          target="_blank"
          rel="noreferrer"
        >
          Suggest an integration
        </a>
        .
      </p>
    </div>
  );
}

function ProxyCard({ value }: { value: string }) {
  const qc = useQueryClient();
  const [v, setV] = useState(value);
  const [err, setErr] = useState<string>();
  const save = useMutation({
    mutationFn: () => api('/integrations/proxy', { method: 'PUT', body: { proxy_url: v.trim() } }),
    onSuccess: () => {
      setErr(undefined);
      toast.success('Proxy saved');
      void qc.invalidateQueries({ queryKey: ['integrations', 'overview'] });
    },
    onError: (e) => {
      setErr(fieldErrors(e).proxy_url ?? errorText(e));
    },
  });
  return (
    <div className="card" style={{ marginTop: 16, maxWidth: 640 }}>
      <h2>Proxy</h2>
      <Field
        label="Proxy for integrations"
        error={err}
        hint='Accounts with "Use proxy" call the platform through this HTTP proxy. Leave empty for none.'
      >
        <Input
          aria-label="Proxy URL"
          placeholder="http://user:password@host:port"
          value={v}
          onChange={(e) => setV(e.target.value)}
        />
      </Field>
      <Button variant="primary" disabled={save.isPending || v === value} onClick={() => save.mutate()}>
        Save
      </Button>
    </div>
  );
}

/** One platform: its accounts (UI spec §4.18 "Facebook costs" page). */
export function IntegrationAccountsPage() {
  const { provider = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const providers = useProviders();
  const def = providers.data?.find((p) => p.key === provider);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [spend, setSpend] = useState<Account | null>(null);
  const [dns, setDns] = useState<Account | null>(null);
  const list = useQuery({
    queryKey: ['integrations', 'accounts', provider, search],
    queryFn: () =>
      api<Account[]>(`/integrations/accounts?provider=${provider}&search=${encodeURIComponent(search)}`),
    enabled: !!def,
    refetchInterval: 30_000,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['integrations'] });
  const act = useMutation({
    mutationFn: async ({
      a,
      op,
    }: {
      a: Account;
      op: 'sync' | 'test' | 'duplicate' | 'delete' | 'toggle';
    }) => {
      if (op === 'delete') return api(`/integrations/accounts/${a.id}`, { method: 'DELETE' });
      if (op === 'toggle')
        return api(`/integrations/accounts/${a.id}`, {
          method: 'PUT',
          body: { state: a.state === 'active' ? 'disabled' : 'active' },
        });
      return api<{ ok?: boolean; message?: string; rows?: number; clicks?: number; unmatched?: number }>(
        `/integrations/accounts/${a.id}/${op}`,
        { method: 'POST' },
      );
    },
    onSuccess: (r, { op }) => {
      const res = r as { ok?: boolean; message?: string; rows?: number; clicks?: number; unmatched?: number };
      if (op === 'test') (res.ok ? toast.success : toast.error)(res.message ?? '');
      else if (op === 'sync') {
        if (res.ok === false) toast.error(res.message ?? 'Failed');
        else
          toast.success(
            `${res.rows} spend rows, ${res.clicks} clicks updated${res.unmatched ? `, ${res.unmatched} without clicks` : ''}`,
          );
      } else if (op === 'duplicate') toast.success('Duplicated (disabled until you turn it on)');
      else if (op === 'delete') toast.success('Account removed');
      refresh();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  if (providers.isLoading) return <Spinner />;
  if (!def) return <p className="muted">Unknown integration.</p>;
  const costs = def.kinds.includes('costs');
  return (
    <div className="page">
      <PageHeader title={def.label}>
        <Button variant="ghost" onClick={() => navigate('/integrations')}>
          <ArrowLeft size={16} aria-hidden /> Integrations
        </Button>
        <Input
          aria-label="Search account"
          placeholder="Search account"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 200 }}
        />
        <Button variant="primary" onClick={() => setEditing('new')}>
          Add account
        </Button>
      </PageHeader>
      <p className="muted small" style={{ maxWidth: 760 }}>
        {def.description}{' '}
        <a href={def.docs} target="_blank" rel="noreferrer">
          Platform docs
        </a>
      </p>
      {list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <div className="empty-state">
          <p>No {def.label} account yet.</p>
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add account
          </Button>
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Campaigns</th>
              <th>Status</th>
              <th>{costs ? 'Next update' : 'Last activity'}</th>
              <th style={{ width: 70 }}>On</th>
              <th style={{ width: 170 }} />
            </tr>
          </thead>
          <tbody>
            {list.data.map((a) => (
              <tr key={a.id}>
                <td>
                  <button className="link" onClick={() => setEditing(a)}>
                    {a.name}
                  </button>
                  {a.use_proxy && (
                    <span className="badge" style={{ marginLeft: 6 }}>
                      proxy
                    </span>
                  )}
                </td>
                <td className="small">
                  {a.campaigns.length ? (
                    a.campaigns.map((c) => c.name).join(', ')
                  ) : (
                    <span className="muted">All</span>
                  )}
                </td>
                <td>
                  <StatusMark a={a} />
                  {a.status === 'error' && a.last_error && (
                    <div className="text-danger small">{a.last_error}</div>
                  )}
                </td>
                <td className="small">
                  {costs && a.state === 'active' ? (
                    <>
                      {a.next_update_at ? when(a.next_update_at) : 'soon'}{' '}
                      <button
                        className="icon-btn"
                        title="Update costs now"
                        aria-label="Update costs now"
                        disabled={act.isPending}
                        onClick={() => act.mutate({ a, op: 'sync' })}
                      >
                        <RefreshCw size={14} />
                      </button>
                    </>
                  ) : (
                    when(a.last_run_at)
                  )}
                </td>
                <td>
                  <Toggle checked={a.state === 'active'} onChange={() => act.mutate({ a, op: 'toggle' })} />
                </td>
                <td className="row-actions">
                  <Button onClick={() => act.mutate({ a, op: 'test' })} disabled={act.isPending}>
                    Test
                  </Button>
                  {costs && (
                    <button
                      className="icon-btn"
                      title="Imported spend"
                      aria-label="Imported spend"
                      onClick={() => setSpend(a)}
                    >
                      <DollarSign size={15} />
                    </button>
                  )}
                  {def.kinds.includes('dns') && <Button onClick={() => setDns(a)}>A record</Button>}
                  <button
                    className="icon-btn"
                    title="Duplicate"
                    aria-label="Duplicate"
                    onClick={() => act.mutate({ a, op: 'duplicate' })}
                  >
                    <Copy size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    title="Delete"
                    aria-label="Delete"
                    onClick={() => {
                      if (confirm(`Remove ${a.name}? Its imported costs stay on the clicks.`))
                        act.mutate({ a, op: 'delete' });
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <AccountModal
          def={def}
          account={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      {spend && <SpendModal account={spend} onClose={() => setSpend(null)} />}
      {dns && <DnsRecordModal account={dns} onClose={() => setDns(null)} />}
    </div>
  );
}

const initialValues = (def: ProviderInfo, a: Account | null) =>
  Object.fromEntries(
    def.fields.map((f) => [
      f.key,
      f.secret ? '' : (a?.settings[f.key] ?? f.default ?? (f.type === 'checkbox' ? false : '')),
    ]),
  ) as Record<string, unknown>;

/** Connect / edit an account (UI spec §4.18 "Connect Facebook account" modal). */
export function AccountModal({
  def,
  account,
  onClose,
  onSaved,
  campaignId,
}: {
  def: ProviderInfo;
  account: Account | null;
  onClose: () => void;
  onSaved: (a: Account) => void;
  campaignId?: string;
}) {
  const [name, setName] = useState(account?.name ?? '');
  const [campaignIds, setCampaignIds] = useState<string[]>(
    account?.campaign_ids ?? (campaignId ? [campaignId] : []),
  );
  const [values, setValues] = useState(() => initialValues(def, account));
  const [useProxy, setUseProxy] = useState(account?.use_proxy ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [campSearch, setCampSearch] = useState('');
  const campaigns = useOptions('campaigns', campSearch);
  const known = useMemo(() => {
    const m = new Map((campaigns.data ?? []).map((o) => [o.id, o]));
    for (const c of account?.campaigns ?? []) if (!m.has(c.id)) m.set(c.id, c);
    return [...m.values()];
  }, [campaigns.data, account]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        campaign_ids: campaignIds.map(Number),
        values: Object.fromEntries(
          Object.entries(values).map(([k, v]) => {
            const f = def.fields.find((x) => x.key === k);
            return [k, f?.type === 'number' ? Number(v) : v];
          }),
        ),
        use_proxy: useProxy,
      };
      return account
        ? api<Account>(`/integrations/accounts/${account.id}`, { method: 'PUT', body })
        : api<Account>('/integrations/accounts', { method: 'POST', body: { ...body, provider: def.key } });
    },
    onSuccess: (a) => {
      toast.success(account ? 'Saved' : `${def.label} account connected`);
      onSaved(a);
    },
    onError: (e) => {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    },
  });
  const set = (k: string, v: unknown) => setValues((x) => ({ ...x, [k]: v }));
  const groups: { title: string | null; fields: FieldDef[] }[] = [
    { title: null, fields: def.fields.filter((f) => !f.for) },
    ...(['costs', 'conversions'] as const)
      .map((k) => ({ title: KIND_LABEL[k], fields: def.fields.filter((f) => f.for === k) }))
      .filter((g) => g.fields.length),
  ];
  return (
    <Modal
      open
      onClose={onClose}
      title={account ? `${def.label}: ${account.name}` : `Connect ${def.label}`}
      width={620}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={save.isPending || !name.trim()} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : account ? 'Save' : 'Connect'}
          </Button>
        </>
      }
    >
      {account && !account.credentials_readable && (
        <p className="text-danger small">
          The saved credentials cannot be read on this server any more. Enter them again.
        </p>
      )}
      <Field label="Name" error={errors.name}>
        <Input autoFocus aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {!def.kinds.includes('dns') && (
        <Field
          label="Choose campaigns"
          error={errors.campaign_ids}
          hint="Costs and conversions of these AFT campaigns only. None selected means all campaigns."
        >
          <MultiSelect
            value={campaignIds}
            onChange={setCampaignIds}
            options={known}
            allLabel="All campaigns"
            ariaLabel="Campaigns"
            onSearch={setCampSearch}
            width={560}
          />
        </Field>
      )}
      {groups.map((g, gi) => (
        <div key={gi} className={g.title ? 'form-section' : undefined}>
          {g.title && <h3>{g.title}</h3>}
          {g.fields.map((f) =>
            f.type === 'event_map' ? (
              <EventMapField
                key={f.key}
                field={f}
                value={(values[f.key] as Record<string, string>) ?? {}}
                onChange={(v) => set(f.key, v)}
                error={errors[`values.${f.key}`]}
              />
            ) : f.type === 'checkbox' ? (
              <div key={f.key} className="field">
                <Checkbox checked={!!values[f.key]} onChange={(v) => set(f.key, v)}>
                  {f.label}
                </Checkbox>
              </div>
            ) : (
              <Field
                key={f.key}
                label={f.label + (f.required ? ' *' : '')}
                error={errors[`values.${f.key}`]}
                hint={f.secret && account?.secrets_set[f.key] ? 'Saved. Leave empty to keep it.' : f.hint}
              >
                <Input
                  aria-label={f.label}
                  type={f.secret ? 'password' : f.type === 'number' ? 'number' : 'text'}
                  autoComplete="off"
                  placeholder={f.secret && account?.secrets_set[f.key] ? '••••••••' : f.placeholder}
                  value={String(values[f.key] ?? '')}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              </Field>
            ),
          )}
        </div>
      ))}
      {errors.values && <p className="field-error">{errors.values}</p>}
      <div className="field">
        <Checkbox checked={useProxy} onChange={setUseProxy}>
          Use proxy
        </Checkbox>
      </div>
    </Modal>
  );
}

interface ConvType {
  key: string;
  name: string;
}

/** Conversion status → platform event (or Google conversion action ID); empty means not sent. */
function EventMapField({
  field,
  value,
  onChange,
  error,
}: {
  field: FieldDef;
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  error?: string;
}) {
  const types = useQuery({
    queryKey: ['conversion-types'],
    queryFn: () => api<{ items: ConvType[] }>('/conversion-types').then((r) => r.items),
  });
  return (
    <Field label={field.label} error={error} hint={field.hint}>
      <table className="table compact small event-map">
        <thead>
          <tr>
            <th>AFT status</th>
            <th>Send as</th>
          </tr>
        </thead>
        <tbody>
          {(types.data ?? []).map((t) => (
            <tr key={t.key}>
              <td>{t.name}</td>
              <td>
                <Input
                  aria-label={`Event for ${t.name}`}
                  placeholder="not sent"
                  value={value[t.key] ?? ''}
                  onChange={(e) => {
                    const next = { ...value, [t.key]: e.target.value.trim() };
                    if (!next[t.key]) delete next[t.key];
                    onChange(next);
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Field>
  );
}

function SpendModal({ account, onClose }: { account: Account; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['integrations', 'costs', account.id],
    queryFn: () =>
      api<
        {
          ad_campaign_id: string;
          campaign_id: string;
          campaign: string | null;
          amount: string;
          hours: number;
          last_hour: string;
        }[]
      >(`/integrations/accounts/${account.id}/costs`),
  });
  return (
    <Modal open onClose={onClose} title={`Imported spend: ${account.name}`} width={720}>
      <p className="muted small">
        Last 3 days, in the base currency. Spend without clicks means no click of the linked campaigns carried
        that ad campaign ID: pass the platform&apos;s campaign ID into the Ad campaign ID parameter of the
        traffic source.
      </p>
      {!q.data ? (
        <Spinner />
      ) : !q.data.length ? (
        <p className="muted">Nothing imported yet.</p>
      ) : (
        <table className="table compact">
          <thead>
            <tr>
              <th>Ad campaign ID</th>
              <th>AFT campaign</th>
              <th className="num">Spend</th>
              <th className="num">Hours</th>
              <th>Last hour</th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((r) => (
              <tr key={`${r.ad_campaign_id}-${r.campaign_id}`}>
                <td className="mono">{r.ad_campaign_id}</td>
                <td>
                  {r.campaign_id === '0' ? (
                    <span className="text-warning">No clicks</span>
                  ) : (
                    <Link to={`/campaigns/${r.campaign_id}`}>{r.campaign ?? `#${r.campaign_id}`}</Link>
                  )}
                </td>
                <td className="num">{Number(r.amount).toFixed(2)}</td>
                <td className="num">{r.hours}</td>
                <td>{formatDateTime(r.last_hour)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

/** Points one or more names at this server with the DNS account. */
export function DnsRecordModal({
  account,
  names: initial = [],
  onClose,
}: {
  account: Pick<Account, 'id' | 'name'>;
  names?: string[];
  onClose: () => void;
}) {
  const [names, setNames] = useState(initial.join(', '));
  const [ip, setIp] = useState('');
  const run = useMutation({
    mutationFn: () =>
      api<{ ip: string; results: { name: string; ok: boolean; message: string }[] }>(
        '/integrations/dns-record',
        {
          method: 'POST',
          body: {
            account_id: Number(account.id),
            names: names
              .split(/[\s,]+/)
              .map((s) => s.trim())
              .filter(Boolean),
            ...(ip.trim() ? { ip: ip.trim() } : {}),
          },
        },
      ),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Create A record with ${account.name}`}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" disabled={run.isPending || !names.trim()} onClick={() => run.mutate()}>
            {run.isPending ? 'Working…' : 'Create'}
          </Button>
        </>
      }
    >
      <Field label="Domains" hint="Comma separated; subdomains work too.">
        <Input aria-label="Domains" value={names} onChange={(e) => setNames(e.target.value)} />
      </Field>
      <Field label="Server IP" hint="Empty: the PUBLIC_IP of this server.">
        <Input aria-label="Server IP" value={ip} placeholder="auto" onChange={(e) => setIp(e.target.value)} />
      </Field>
      {run.data && (
        <ul className="plain-list small">
          {run.data.results.map((r) => (
            <li key={r.name} className={r.ok ? 'text-success' : 'text-danger'}>
              {r.ok ? '✓' : '⚠'} {r.message}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/** Under the DNS instructions of a domain: create the record with a connected Cloudflare or Namecheap account. */
export function DnsAutoCreate({ names }: { names: string[] }) {
  const [open, setOpen] = useState<Account | null>(null);
  const q = useQuery({
    queryKey: ['integrations', 'dns-accounts'],
    queryFn: async () =>
      (await api<Account[]>('/integrations/accounts')).filter(
        (a) => (a.provider === 'cloudflare' || a.provider === 'namecheap') && a.state === 'active',
      ),
    retry: false,
  });
  if (!q.data?.length) return null;
  return (
    <div className="dns-auto small">
      Or let AFT create it:{' '}
      {q.data.map((a) => (
        <Button key={a.id} onClick={() => setOpen(a)}>
          {a.provider === 'cloudflare' ? 'Cloudflare' : 'Namecheap'}: {a.name}
        </Button>
      ))}
      {open && <DnsRecordModal account={open} names={names} onClose={() => setOpen(null)} />}
    </div>
  );
}
