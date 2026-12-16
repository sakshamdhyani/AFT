import { useQuery, useQueryClient } from '@tanstack/react-query';
import { docsUrl } from '../../lib/docs';
import { CircleHelp, Pencil, RefreshCw, RotateCw, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DnsAutoCreate } from '../integrations/IntegrationsPage';
import { api } from '../../api/client';
import { errorText, fieldErrors, useGroups, useOptions } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { Combobox } from '../../components/Combobox';
import { Checkbox, CopyButton, Segmented, Textarea, Toggle } from '../../components/controls';
import { Modal } from '../../components/Modal';
import { Button, Field, PageHeader, Select, Spinner } from '../../components/ui';
import { canCreate, canEdit } from '../../grid/EntityListPage';
import { GroupsModal } from '../../grid/GroupsModal';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

export type DomainStatus = 'awaiting_dns' | 'requesting_cert' | 'ok' | 'error' | 'suspended';

export interface Domain {
  id: string;
  name: string;
  group_id: string | null;
  group: string | null;
  allow_indexing: boolean;
  admin_access: boolean;
  https_only: boolean;
  index_campaign_id: string | null;
  index_campaign: string | null;
  intercept_404: boolean;
  cloudflare_proxy: boolean;
  dns_provider: string | null;
  status: DomainStatus;
  error: string | null;
  dns_ok: boolean;
  resolved_ips: string[];
  cert_expires_at: string | null;
  next_check_at: string;
  last_checked_at: string | null;
  notes: string | null;
  campaigns_count: number;
}

export const STATUS_LABEL: Record<DomainStatus, string> = {
  awaiting_dns: 'Awaiting DNS',
  requesting_cert: 'Requesting certificate',
  ok: 'OK',
  error: 'Error',
  suspended: 'Suspended',
};

const PROVIDERS: Record<string, string> = {
  cloudflare: 'Cloudflare',
  namecheap: 'Namecheap',
  other: 'Other',
};
const HELP = docsUrl('domains.md');

export function StatusChip({ status }: { status: DomainStatus }) {
  return (
    <span className={`status-pill dom-${status}`}>
      {status === 'requesting_cert' && <RotateCw size={11} className="spin" />} {STATUS_LABEL[status]}
    </span>
  );
}

function relative(iso: string | null): string {
  if (!iso) return '';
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

/** Domains page (docs/AFT-UI-spec.md §4.14, §8.7). */
export function DomainsPage() {
  const me = useCurrentUser();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const filters = {
    group_id: params.get('group_id') ?? '',
    status: params.get('status') ?? '',
    dns_provider: params.get('dns_provider') ?? '',
  };
  const setFilter = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  useEffect(() => {
    const t = setTimeout(() => setFilter('search', search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const qs = new URLSearchParams(
    Object.entries({ ...filters, search: params.get('search') ?? '' }).filter(([, v]) => v),
  ).toString();
  const list = useQuery({
    queryKey: ['domains', qs],
    queryFn: () => api<{ items: Domain[]; server_ips: string[] }>(`/domains${qs ? `?${qs}` : ''}`),
    // Statuses change in the background; poll while anything is still settling.
    refetchInterval: (q) =>
      q.state.data?.items.some((d) => d.status === 'awaiting_dns' || d.status === 'requesting_cert')
        ? 10_000
        : 60_000,
  });
  const groups = useGroups('domain');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const editable = canEdit(me, 'domains');
  const items = list.data?.items ?? [];
  const ips = list.data?.server_ips ?? [];
  const refresh = () => void qc.invalidateQueries({ queryKey: ['domains'] });

  const bulk = async (ids: string[], action: 'delete' | 'check' | 'move_group', group_id?: string | null) => {
    try {
      await api('/domains/bulk', { method: 'POST', body: { ids, action, group_id } });
      toast.success(
        action === 'check'
          ? 'Check queued: results in about a minute'
          : action === 'delete'
            ? 'Moved to archive'
            : 'Moved',
      );
      if (action === 'delete') setSelected(new Set());
      refresh();
      void qc.invalidateQueries({ queryKey: ['groups'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const allChecked = items.length > 0 && items.every((d) => selected.has(d.id));

  return (
    <>
      <PageHeader title="Domains" />
      <div className="toolbar wrap">
        {canCreate(me, 'domains') && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add
          </Button>
        )}
        <Button onClick={() => setGroupsOpen(true)}>Groups</Button>
        <div className="search-input">
          <Search size={15} />
          <input
            className="input"
            placeholder="Search domain"
            aria-label="Search domain"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <a className="help-link" href={HELP} target="_blank" rel="noreferrer">
          <CircleHelp size={15} /> How to add a domain?
        </a>
        <ServerIpBadge ips={ips} />
        <span className="grow" />
        <div className="toolbar-group">
          <select
            className="input"
            aria-label="Group filter"
            value={filters.group_id}
            onChange={(e) => setFilter('group_id', e.target.value)}
          >
            <option value="">All groups</option>
            {groups.data?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Status filter"
            value={filters.status}
            onChange={(e) => setFilter('status', e.target.value)}
          >
            <option value="">All statuses</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="DNS provider filter"
            value={filters.dns_provider}
            onChange={(e) => setFilter('dns_provider', e.target.value)}
          >
            <option value="">All DNS providers</option>
            {Object.entries(PROVIDERS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="unknown">Not detected</option>
          </select>
          <button
            className="icon-btn"
            aria-label="Refresh"
            title="Refresh"
            onClick={() => void list.refetch()}
          >
            <RefreshCw size={17} className={list.isFetching ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {editable && selected.size > 0 && (
        <div className="bulk-bar">
          <span>{selected.size} selected</span>
          <Button onClick={() => void bulk([...selected], 'check')}>Check now</Button>
          <select
            className="input"
            aria-label="Move to group"
            value=""
            onChange={(e) =>
              void bulk([...selected], 'move_group', e.target.value === 'none' ? null : e.target.value)
            }
          >
            <option value="" disabled>
              Move to group…
            </option>
            <option value="none">No group</option>
            {groups.data?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <Button
            variant="danger"
            onClick={() => {
              if (confirm(`Move ${selected.size} domain(s) to the archive?`))
                void bulk([...selected], 'delete');
            }}
          >
            Delete
          </Button>
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      {list.isLoading ? (
        <Spinner />
      ) : !items.length ? (
        <div className="empty-state">
          {qs
            ? 'No domains match these filters.'
            : 'No domains yet. Add one and point its A record to the server IP.'}
        </div>
      ) : (
        <div className="grid-wrap" tabIndex={0} role="region" aria-label="Table">
          <table className="table grid domains-table">
            <thead>
              <tr>
                {editable && (
                  <th style={{ width: 32 }}>
                    <Checkbox
                      aria-label="Select all"
                      checked={allChecked}
                      indeterminate={selected.size > 0 && !allChecked}
                      onChange={(v) => setSelected(v ? new Set(items.map((d) => d.id)) : new Set())}
                    />
                  </th>
                )}
                <th style={{ width: 60 }}>ID</th>
                <th style={{ minWidth: 220 }}>Domain</th>
                <th>Index page</th>
                <th className="num" style={{ width: 90 }}>
                  Campaigns
                </th>
                <th>Group</th>
                <th style={{ width: 110 }}>DNS provider</th>
                <th style={{ width: 200 }}>Status</th>
                <th style={{ width: 150 }}>SSL until</th>
                <th style={{ width: 140 }}>Next check</th>
                <th style={{ width: 110 }} />
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id}>
                  {editable && (
                    <td>
                      <Checkbox
                        aria-label={`Select ${d.name}`}
                        checked={selected.has(d.id)}
                        onChange={(v) => {
                          const n = new Set(selected);
                          if (v) n.add(d.id);
                          else n.delete(d.id);
                          setSelected(n);
                        }}
                      />
                    </td>
                  )}
                  <td className="muted">{d.id}</td>
                  <td>
                    <button className="link dom-name" onClick={() => setEditing(d.id)}>
                      {d.name}
                    </button>
                    <span className="flag-row">
                      {d.cloudflare_proxy && <span className="badge">Cloudflare</span>}
                      {!d.https_only && <span className="badge">HTTP</span>}
                      {d.admin_access && <span className="badge">Admin</span>}
                      {d.allow_indexing && <span className="badge">Indexed</span>}
                    </span>
                  </td>
                  <td>
                    {d.index_campaign ?? <span className="muted">—</span>}
                    {d.intercept_404 && <span className="badge">404</span>}
                  </td>
                  <td className="num">{d.campaigns_count}</td>
                  <td>{d.group ?? ''}</td>
                  <td>
                    {d.dns_provider ? (
                      (PROVIDERS[d.dns_provider] ?? d.dns_provider)
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <StatusChip status={d.status} />
                    {d.error && d.status !== 'ok' && (
                      <div className={`small ${d.status === 'awaiting_dns' ? 'muted' : 'text-danger'} break`}>
                        {d.error}
                      </div>
                    )}
                  </td>
                  <td className="small">
                    {d.cert_expires_at ? new Date(d.cert_expires_at).toLocaleDateString() : ''}
                  </td>
                  <td className="small muted" title={formatDateTime(d.next_check_at)}>
                    {relative(d.next_check_at)}
                  </td>
                  <td className="cell-actions">
                    <button
                      className="icon-btn tiny"
                      title="Check now"
                      aria-label={`Check ${d.name} now`}
                      onClick={() => void bulk([d.id], 'check')}
                    >
                      <RotateCw size={14} />
                    </button>
                    <button
                      className="icon-btn tiny"
                      aria-label={`Edit ${d.name}`}
                      onClick={() => setEditing(d.id)}
                    >
                      <Pencil size={14} />
                    </button>
                    {editable && (
                      <button
                        className="icon-btn tiny danger"
                        aria-label={`Delete ${d.name}`}
                        onClick={() => {
                          if (confirm(`Move "${d.name}" to the archive?`)) void bulk([d.id], 'delete');
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {groupsOpen && (
        <GroupsModal
          kind="domain"
          canManage={canCreate(me, 'domains')}
          onClose={() => setGroupsOpen(false)}
          onFilter={(gid) => setFilter('group_id', gid)}
        />
      )}
      {editing && (
        <DomainEditor
          id={editing === 'new' ? null : editing}
          ips={ips}
          readOnly={editing !== 'new' && !editable}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
    </>
  );
}

function ServerIpBadge({ ips }: { ips: string[] }) {
  if (!ips.length)
    return (
      <span className="server-ip muted small" title="Set PUBLIC_IP in the server environment">
        Server IP not set
      </span>
    );
  return (
    <span className="server-ip">
      <span className="muted small">Server IP</span> <code>{ips.join(', ')}</code>{' '}
      <CopyButton text={ips[0]!} />
    </span>
  );
}

interface Form {
  names: string;
  group_id: string;
  allow_indexing: boolean;
  admin_access: boolean;
  https_only: boolean;
  index_campaign_id: string | null;
  intercept_404: boolean;
  cloudflare_proxy: boolean;
  notes: string;
}
const empty: Form = {
  names: '',
  group_id: '',
  allow_indexing: false,
  admin_access: false,
  https_only: true,
  index_campaign_id: null,
  intercept_404: false,
  cloudflare_proxy: false,
  notes: '',
};

function DomainEditor({
  id,
  ips,
  readOnly,
  onClose,
  onSaved,
}: {
  id: string | null;
  ips: string[];
  readOnly: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const detail = useQuery({
    queryKey: ['domains', 'one', id],
    queryFn: () => api<Domain>(`/domains/${id}`),
    enabled: !!id,
    refetchInterval: 10_000,
  });
  const log = useQuery({
    queryKey: ['domains', 'ssl-log', id],
    queryFn: () =>
      api<{ items: { id: string; created_at: string; event: string; message: string | null }[] }>(
        `/domains/${id}/ssl-log`,
      ),
    enabled: !!id,
  });
  const groups = useGroups('domain');
  const [campaignSearch, setCampaignSearch] = useState('');
  const campaigns = useOptions('campaigns', campaignSearch);
  const [form, setForm] = useState<Form | null>(id ? null : empty);
  const d = detail.data;
  const f: Form | null =
    form ??
    (d
      ? {
          names: d.name,
          group_id: d.group_id ?? '',
          allow_indexing: d.allow_indexing,
          admin_access: d.admin_access,
          https_only: d.https_only,
          index_campaign_id: d.index_campaign_id,
          intercept_404: d.intercept_404,
          cloudflare_proxy: d.cloudflare_proxy,
          notes: d.notes ?? '',
        }
      : null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => f && setForm({ ...f, [k]: v });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [addMore, setAddMore] = useState(false);
  const [added, setAdded] = useState<string[] | null>(null);
  const count = useMemo(() => (f ? f.names.split(/[\s,;]+/).filter(Boolean).length : 0), [f]);

  const save = async () => {
    if (!f) return;
    setSaving(true);
    setErrors({});
    const settings = {
      group_id: f.group_id || null,
      allow_indexing: f.allow_indexing,
      admin_access: f.admin_access,
      https_only: f.https_only,
      index_campaign_id: f.index_campaign_id,
      intercept_404: f.index_campaign_id ? f.intercept_404 : false,
      cloudflare_proxy: f.cloudflare_proxy,
      notes: f.notes || null,
    };
    try {
      if (id) {
        await api(`/domains/${id}`, { method: 'PATCH', body: settings });
        toast.success('Domain saved');
        onSaved();
        onClose();
      } else {
        const r = await api<{ created: { id: string; name: string }[]; skipped: string[] }>('/domains', {
          method: 'POST',
          body: { names: f.names, ...settings },
        });
        if (r.skipped.length) toast.error(`Already added: ${r.skipped.join(', ')}`);
        if (r.created.length)
          toast.success(r.created.length === 1 ? 'Domain added' : `${r.created.length} domains added`);
        onSaved();
        if (addMore) setForm({ ...f, names: '' });
        else setAdded(r.created.map((c) => c.name));
      }
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  if (added) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Point the DNS to this server"
        footer={
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <DnsHelp ips={ips} names={added} cloudflare={!!f?.cloudflare_proxy} />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={id ? `Domain: ${d?.name ?? ''}` : 'Add domain'}
      width={640}
      footer={
        <>
          {!id && !readOnly && (
            <span className="footer-left">
              <Checkbox checked={addMore} onChange={setAddMore}>
                Add more
              </Checkbox>
            </span>
          )}
          <Button onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {!readOnly && (
            <Button variant="primary" disabled={!f || saving || (!id && !count)} onClick={() => void save()}>
              {saving ? 'Saving…' : id ? 'Save' : count > 1 ? `Add ${count} domains` : 'Add'}
            </Button>
          )}
        </>
      }
    >
      {!f ? (
        <Spinner />
      ) : (
        <>
          {id && d ? (
            <div className="domain-state">
              <StatusChip status={d.status} />
              {d.error && (
                <p className={d.status === 'awaiting_dns' ? 'muted small' : 'text-danger small'}>{d.error}</p>
              )}
              <dl className="kv small">
                <dt>Resolves to</dt>
                <dd>{d.resolved_ips.length ? d.resolved_ips.join(', ') : '—'}</dd>
                <dt>Certificate</dt>
                <dd>{d.cert_expires_at ? `valid until ${formatDateTime(d.cert_expires_at)}` : '—'}</dd>
                <dt>Last check</dt>
                <dd>
                  {d.last_checked_at ? formatDateTime(d.last_checked_at) : 'not yet'}; next{' '}
                  {relative(d.next_check_at)}
                </dd>
              </dl>
              {d.status !== 'ok' && (
                <DnsHelp ips={ips} names={[d.name]} cloudflare={d.cloudflare_proxy} compact />
              )}
            </div>
          ) : (
            <Field
              label="Domain"
              error={errors.names}
              hint="One or many, separated by commas or new lines. Lower-case; a subdomain is a domain of its own."
            >
              <Textarea
                rows={3}
                autoFocus
                aria-label="Domains"
                placeholder="example.com, track.example.org"
                value={f.names}
                onChange={(e) => set('names', e.target.value)}
              />
            </Field>
          )}
          <fieldset disabled={readOnly} className="plain-fieldset">
            <div className="form-grid">
              <Field label="Group" error={errors.group_id}>
                <Select value={f.group_id} onChange={(e) => set('group_id', e.target.value)}>
                  <option value="">No group</option>
                  {groups.data?.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Index page"
                error={errors.index_campaign_id}
                hint="Campaign served on the domain's root URL /"
              >
                <Combobox
                  ariaLabel="Index page campaign"
                  placeholder="Type to search campaigns"
                  value={f.index_campaign_id}
                  valueLabel={d?.index_campaign}
                  options={campaigns.data ?? []}
                  onSearch={setCampaignSearch}
                  onChange={(v) =>
                    setForm({ ...f, index_campaign_id: v, intercept_404: v ? f.intercept_404 : false })
                  }
                />
              </Field>
            </div>
            <div className="form-grid">
              <Field label="Crawlers">
                <Segmented
                  name="Crawlers"
                  value={f.allow_indexing ? 'allow' : 'deny'}
                  onChange={(v) => set('allow_indexing', v === 'allow')}
                  options={[
                    { value: 'allow', label: 'Allow indexing' },
                    { value: 'deny', label: 'Disallow' },
                  ]}
                />
              </Field>
              <Field
                label="Admin dashboard"
                hint="The server IP always opens the admin, so you cannot lock yourself out."
              >
                <Segmented
                  name="Admin dashboard"
                  value={f.admin_access ? 'allow' : 'deny'}
                  onChange={(v) => set('admin_access', v === 'allow')}
                  options={[
                    { value: 'allow', label: 'Allow access' },
                    { value: 'deny', label: 'Deny access' },
                  ]}
                />
              </Field>
            </div>
            <div className="form-grid">
              <Field label="HTTPS-only" hint="Plain HTTP requests are redirected to HTTPS.">
                <Segmented
                  name="HTTPS-only"
                  value={f.https_only ? 'on' : 'off'}
                  onChange={(v) => set('https_only', v === 'on')}
                  options={[
                    { value: 'on', label: 'On' },
                    { value: 'off', label: 'Off' },
                  ]}
                />
              </Field>
              <Field label="Options" error={errors.intercept_404}>
                <div className="stack-sm">
                  <Toggle
                    checked={f.intercept_404}
                    onChange={(v) => set('intercept_404', v)}
                    label={
                      f.index_campaign_id
                        ? 'Intercept 404: unknown paths open the index page'
                        : 'Intercept 404 (needs an index page)'
                    }
                  />
                  <Toggle
                    checked={f.cloudflare_proxy}
                    onChange={(v) => set('cloudflare_proxy', v)}
                    label="Behind the Cloudflare proxy (orange cloud)"
                  />
                </div>
              </Field>
            </div>
            <Field label="Notes">
              <Textarea rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
            </Field>
          </fieldset>
          {id && (log.data?.items.length ?? 0) > 0 && (
            <details className="ssl-log">
              <summary>SSL log ({log.data!.items.length})</summary>
              <table className="table compact small">
                <tbody>
                  {log.data!.items.map((x) => (
                    <tr key={x.id}>
                      <td style={{ width: 160 }}>{formatDateTime(x.created_at)}</td>
                      <td style={{ width: 150 }}>
                        {STATUS_LABEL[x.event as DomainStatus] ?? x.event.replace('_', ' ')}
                      </td>
                      <td>{x.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}

function DnsHelp({
  ips,
  names,
  cloudflare,
  compact,
}: {
  ips: string[];
  names: string[];
  cloudflare: boolean;
  compact?: boolean;
}) {
  const v4 = ips.filter((ip) => !ip.includes(':'));
  const v6 = ips.filter((ip) => ip.includes(':'));
  return (
    <div className={compact ? 'dns-help compact' : 'dns-help'}>
      {!compact && (
        <p>
          Added: <strong>{names.join(', ')}</strong>. At your DNS provider, create these records for each
          domain and remove any other A, AAAA or CNAME records for the same name:
        </p>
      )}
      <table className="table compact small">
        <thead>
          <tr>
            <th>Type</th>
            <th>Name</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {(v4.length ? v4 : ['<server IP>']).map((ip) => (
            <tr key={ip}>
              <td>A</td>
              <td>{names.length === 1 ? names[0] : '@ (each domain)'}</td>
              <td>
                <code>{ip}</code> {ip !== '<server IP>' && <CopyButton text={ip} />}
              </td>
            </tr>
          ))}
          {v6.map((ip) => (
            <tr key={ip}>
              <td>AAAA</td>
              <td>{names.length === 1 ? names[0] : '@ (each domain)'}</td>
              <td>
                <code>{ip}</code> <CopyButton text={ip} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        {cloudflare
          ? 'With the Cloudflare proxy on, set SSL/TLS to Flexible or Full. AFT checks the domain through Cloudflare.'
          : 'AFT checks DNS every few minutes, then issues a free Let’s Encrypt certificate automatically. DNS changes can take up to a few hours.'}
      </p>
      <DnsAutoCreate names={names} />
    </div>
  );
}
