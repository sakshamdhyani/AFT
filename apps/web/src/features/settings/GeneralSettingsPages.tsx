import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { Checkbox, Segmented, Textarea } from '../../components/controls';
import { TagInput } from '../../components/TagInput';
import { Button, Field, Input, PageHeader, Select, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

/** Settings → Main, Bot lists, System, Privacy (docs/AFT-UI-spec.md §4.16, §8.12). */

type Values = Record<string, unknown>;
interface GeneralSettings {
  values: Values;
  currencies: string[];
  param_fields: string[];
}

const KEY = ['settings', 'general'] as const;

export function useGeneralSettings() {
  return useQuery({ queryKey: KEY, queryFn: () => api<GeneralSettings>('/settings/general') });
}

/** Draft of a subset of keys, with save and dirty tracking. */
function useDraft(keys: string[]) {
  const qc = useQueryClient();
  const q = useGeneralSettings();
  const [draft, setDraft] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const pick = (v: Values) => Object.fromEntries(keys.map((k) => [k, v[k]]));
  const loaded = q.data ? pick(q.data.values) : null;

  useEffect(() => {
    if (q.data) setDraft(pick(q.data.values));
  }, [q.data]);

  const dirty = !!loaded && JSON.stringify(loaded) !== JSON.stringify(draft);
  const set = (k: string, v: unknown) => setDraft((d) => ({ ...d, [k]: v }));
  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const body = Object.fromEntries(
        Object.entries(draft).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(loaded?.[k])),
      );
      const r = await api<{ values: Values }>('/settings/general', { method: 'PATCH', body });
      qc.setQueryData<GeneralSettings>(KEY, (old) => (old ? { ...old, values: r.values } : old));
      toast.success('Settings saved');
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return { q, draft, set, dirty, save, saving, errors };
}

function SaveButton({ d }: { d: ReturnType<typeof useDraft> }) {
  return (
    <Button variant="primary" disabled={!d.dirty || d.saving} onClick={() => void d.save()}>
      {d.saving ? 'Saving…' : 'Save'}
    </Button>
  );
}

function Check({
  d,
  k,
  children,
  hint,
}: {
  d: ReturnType<typeof useDraft>;
  k: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="setting-check">
      <Checkbox checked={d.draft[k] === true} onChange={(v) => d.set(k, v)}>
        {children}
      </Checkbox>
      {hint && <div className="field-hint">{hint}</div>}
      {d.errors[k] && <div className="field-error">{d.errors[k]}</div>}
    </div>
  );
}

function NumberField({
  d,
  k,
  label,
  hint,
  min,
  max,
}: {
  d: ReturnType<typeof useDraft>;
  k: string;
  label: string;
  hint?: string;
  min: number;
  max: number;
}) {
  const v = d.draft[k];
  return (
    <Field label={label} hint={hint} error={d.errors[k]}>
      <Input
        type="number"
        min={min}
        max={max}
        value={typeof v === 'number' ? v : ''}
        onChange={(e) => d.set(k, e.target.value === '' ? undefined : Number(e.target.value))}
        style={{ maxWidth: 160 }}
      />
    </Field>
  );
}

// ---------------------------------------------------------------------------------------------

const MAIN_KEYS = [
  'main.lander_path',
  'main.currency',
  'main.s2s_timeout_s',
  'main.campaign_autosave',
  'main.admin_by_ip',
  'main.tracking_cookies',
  'main.ignore_prefetch',
  'main.param_aliases',
];

export function MainSettingsPage() {
  const d = useDraft(MAIN_KEYS);
  const [aliasesOpen, setAliasesOpen] = useState(false);
  if (!d.q.data) return <Spinner />;
  const aliases = (d.draft['main.param_aliases'] as Record<string, string[]> | undefined) ?? {};
  const aliasCount = Object.values(aliases).reduce((n, a) => n + a.length, 0);
  return (
    <>
      <PageHeader title="Main">
        <SaveButton d={d} />
      </PageHeader>
      <div className="settings-card">
        <Field
          label="URL path for landings"
          hint="Local landing pages open at https://<domain><path>/<landing>/"
          error={d.errors['main.lander_path']}
        >
          <Input
            value={String(d.draft['main.lander_path'] ?? '')}
            onChange={(e) => d.set('main.lander_path', e.target.value)}
            style={{ maxWidth: 240 }}
          />
        </Field>
        <Field
          label="Currency"
          hint="Reports, costs and revenue are shown in this currency. Other currencies convert at daily ECB rates."
          error={d.errors['main.currency']}
        >
          <Select
            value={String(d.draft['main.currency'] ?? 'USD')}
            onChange={(e) => d.set('main.currency', e.target.value)}
            style={{ maxWidth: 160 }}
          >
            {d.q.data.currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <NumberField
          d={d}
          k="main.s2s_timeout_s"
          label="S2S postback timeout (sec)"
          hint="How long to wait for a traffic source to answer a postback."
          min={1}
          max={60}
        />
        <Check
          d={d}
          k="main.campaign_autosave"
          hint="Save the campaign editor a few seconds after each change."
        >
          Enable campaign autosave
        </Check>
        <Check
          d={d}
          k="main.admin_by_ip"
          hint="When off, the admin opens only on domains with Admin dashboard allowed (and on 127.0.0.1)."
        >
          Admin dashboard accessible by IP
        </Check>
        <Check
          d={d}
          k="main.tracking_cookies"
          hint="Campaign uniqueness can use a first-party cookie in the visitor's browser."
        >
          Enable tracking cookies
        </Check>
        <Check
          d={d}
          k="main.ignore_prefetch"
          hint="Browser and messenger link previews are answered without counting a click."
        >
          Ignore prefetch requests
        </Check>
      </div>

      <button className="collapse-head" onClick={() => setAliasesOpen((o) => !o)} aria-expanded={aliasesOpen}>
        {aliasesOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Global aliases for parameters
        {aliasCount > 0 && <span className="badge">{aliasCount}</span>}
      </button>
      {aliasesOpen && (
        <>
          <p className="muted">
            Other query names to read a parameter from in every campaign, e.g. <code>clickid</code> or{' '}
            <code>gclid</code> for <code>sub_id_1</code>. A campaign's own parameter names come first.
          </p>
          {d.errors['main.param_aliases'] && <p className="field-error">{d.errors['main.param_aliases']}</p>}
          <table className="table alias-table">
            <tbody>
              {d.q.data.param_fields.map((f) => (
                <tr key={f}>
                  <td className="mono" style={{ width: 160 }}>
                    {f}
                  </td>
                  <td>
                    <TagInput
                      ariaLabel={`Aliases for ${f}`}
                      value={aliases[f] ?? []}
                      onChange={(v) => d.set('main.param_aliases', { ...aliases, [f]: v })}
                      placeholder="Add a name…"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------

const BOT_KEYS = [
  'bots.extra_ua_list',
  'bots.ip_list',
  'bots.ip_files',
  'bots.empty_ua_is_bot',
  'bots.spam_referrers',
  'bots.skip_cost',
];

interface BotLists {
  ips: string[];
  signatures: string[];
  bundled_ranges: number;
  rejected?: string[];
  rejected_count?: number;
}

function ListEditor({
  title,
  hint,
  items,
  placeholder,
  onAction,
}: {
  title: string;
  hint: ReactNode;
  items: string[];
  placeholder: string;
  onAction: (action: 'add' | 'remove' | 'clear', text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const run = async (action: 'add' | 'remove' | 'clear') => {
    if (action === 'clear' && !confirm(`Remove all ${items.length} entries from "${title}"?`)) return;
    setBusy(true);
    try {
      if (await onAction(action, text)) setText('');
    } finally {
      setBusy(false);
    }
  };
  const shown = showAll ? items : items.slice(0, 200);
  return (
    <div className="settings-card">
      <h2 className="section-title">{title}</h2>
      <p className="muted small">{hint}</p>
      <Textarea
        rows={5}
        value={text}
        placeholder={placeholder}
        aria-label={title}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row-actions">
        <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void run('add')}>
          Add
        </Button>
        <Button disabled={busy || !text.trim()} onClick={() => void run('remove')}>
          Remove
        </Button>
        <Button variant="danger" disabled={busy || !items.length} onClick={() => void run('clear')}>
          Clear all
        </Button>
        <span className="muted small">{items.length.toLocaleString()} in the list</span>
      </div>
      {items.length > 0 && (
        <div className="list-preview mono">
          {shown.join('\n')}
          {items.length > shown.length && (
            <button className="link" onClick={() => setShowAll(true)}>
              Show all {items.length.toLocaleString()}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function BotListsPage() {
  const d = useDraft(BOT_KEYS);
  const qc = useQueryClient();
  const lists = useQuery({
    queryKey: ['settings', 'bot-lists'],
    queryFn: () => api<BotLists>('/settings/bot-lists'),
  });
  if (!d.q.data || !lists.data) return <Spinner />;

  const act = (kind: 'ips' | 'signatures') => async (action: 'add' | 'remove' | 'clear', text: string) => {
    try {
      const r = await api<BotLists>(`/settings/bot-lists/${kind}`, {
        method: 'POST',
        body: { action, text },
      });
      qc.setQueryData(['settings', 'bot-lists'], r);
      if (r.rejected_count)
        toast.error(
          `${r.rejected_count} line(s) skipped, not an IP or range: ${r.rejected!.slice(0, 3).join(', ')}${r.rejected_count > 3 ? '…' : ''}`,
        );
      else toast.success('Bot list updated');
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    }
  };

  return (
    <>
      <PageHeader title="Bot lists">
        <SaveButton d={d} />
      </PageHeader>
      <div className="settings-card">
        <Check
          d={d}
          k="bots.extra_ua_list"
          hint="The bundled list of crawlers, monitors, SEO tools, HTTP libraries and headless browsers."
        >
          Enable additional User-Agent bot list
        </Check>
        <Check d={d} k="bots.ip_list" hint="The IPs and ranges below.">
          Enable Bot IP list
        </Check>
        <Check
          d={d}
          k="bots.ip_files"
          hint="botsV2.dat and user_bot1.gdbc from the IP files folder (Settings → Geo DBs)."
        >
          Enable bot IP files
        </Check>
        <Check d={d} k="bots.empty_ua_is_bot">
          Consider empty user-agent as a bot
        </Check>
        <Check
          d={d}
          k="bots.spam_referrers"
          hint="Clicks referred by known referrer-spam sites count as bots."
        >
          Enable Spambot list
        </Check>
        <Check d={d} k="bots.skip_cost" hint="Bot clicks get no cost when costs are updated.">
          Skip bot traffic in cost updates
        </Check>
      </div>
      <ListEditor
        title="Connect additional Bot IP list"
        hint={
          <>
            One per line: <code>1.2.3.4</code>, <code>1.2.3.0/24</code>, <code>1.2.3.4-1.2.3.99</code>,{' '}
            <code>1.2.3.*</code> or IPv6. Overlapping entries merge into ranges; Remove cuts addresses out.
          </>
        }
        items={lists.data.ips}
        placeholder={'66.249.64.0/19\n2001:db8::/32'}
        onAction={act('ips')}
      />
      <ListEditor
        title="Connect additional Bot signatures"
        hint="User-agent fragments, one per line. A click whose user-agent contains one (any case) is a bot."
        items={lists.data.signatures}
        placeholder={'MyMonitor/1.0\nheadless'}
        onAction={act('signatures')}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------

const SYSTEM_KEYS = [
  'system.audit_retention_days',
  'system.lp_token_ttl_min',
  'system.archive_retention_days',
  'system.report_display',
  'system.report_conversion_date',
  'system.stats_enabled',
  'system.stats_retention_days',
];

export function SystemSettingsPage() {
  const d = useDraft(SYSTEM_KEYS);
  if (!d.q.data) return <Spinner />;
  return (
    <>
      <PageHeader title="System">
        <SaveButton d={d} />
      </PageHeader>
      <div className="settings-card">
        <NumberField
          d={d}
          k="system.audit_retention_days"
          label="Audit log retention (days)"
          min={7}
          max={3650}
        />
        <NumberField
          d={d}
          k="system.lp_token_ttl_min"
          label="Expiration time for LP tokens (min)"
          hint="How long a landing page's offer link stays tied to its click."
          min={1}
          max={1440}
        />
        <NumberField
          d={d}
          k="system.archive_retention_days"
          label="Archive retention (days)"
          hint="Deleted campaigns, offers, landings and the rest are purged after this."
          min={1}
          max={3650}
        />
        <Field label="Report display">
          <Segmented
            value={String(d.draft['system.report_display'] ?? 'tree') as 'tree' | 'table'}
            name="Report display"
            onChange={(v) => d.set('system.report_display', v)}
            options={[
              { value: 'tree', label: 'Tree' },
              { value: 'table', label: 'Table' },
            ]}
          />
        </Field>
        <Field
          label="Report conversion date"
          hint="Which date a conversion counts on in reports, by default."
        >
          <Segmented
            value={String(d.draft['system.report_conversion_date'] ?? 'conversion') as 'click' | 'conversion'}
            name="Report conversion date"
            onChange={(v) => d.set('system.report_conversion_date', v)}
            options={[
              { value: 'click', label: 'Click' },
              { value: 'conversion', label: 'Conversion' },
            ]}
          />
        </Field>
        <Check d={d} k="system.stats_enabled" hint="When off, clicks are still routed but not stored.">
          Enable statistics
        </Check>
        {d.draft['system.stats_enabled'] === true && (
          <NumberField
            d={d}
            k="system.stats_retention_days"
            label="Statistics data retention (days)"
            hint="Raw clicks and conversions older than this are deleted. Daily totals stay."
            min={7}
            max={3650}
          />
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

const PRIVACY_KEYS = ['privacy.gdpr_mode'];

export function PrivacySettingsPage() {
  const d = useDraft(PRIVACY_KEYS);
  if (!d.q.data) return <Spinner />;
  return (
    <>
      <PageHeader title="Privacy">
        <SaveButton d={d} />
      </PageHeader>
      <div className="settings-card">
        <Check
          d={d}
          k="privacy.gdpr_mode"
          hint="AFT sets no cookies on visitors; uniqueness uses IP and user-agent instead."
        >
          GDPR mode
        </Check>
        <p className="muted small">
          AFT sends no usage data anywhere. Visitor IPs are stored with clicks for reports and are deleted
          with them after the statistics retention period (Settings → System).
        </p>
      </div>
    </>
  );
}
