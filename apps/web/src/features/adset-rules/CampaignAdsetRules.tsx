import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { Checkbox, Toggle } from '../../components/controls';
import { Button, Field, Input, Select, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

export type RuleWindow = 'today' | 'yesterday' | 'last_3d' | 'last_7d';
export const WINDOW_LABELS: Record<RuleWindow, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last_3d: 'Last 3 days (with today)',
  last_7d: 'Last 7 days (with today)',
};
const ADSET_FIELDS = [
  ...Array.from({ length: 30 }, (_, i) => `sub_id_${i + 1}`),
  'external_id',
  'creative_id',
];

interface Rule {
  id: string;
  integration_account_id: string | null;
  cpl_limit: number | null;
  cost_limit: number | null;
  time_window: RuleWindow;
  lead_types: string[];
  adset_param: string;
  enabled: boolean;
  last_run_at: string | null;
  last_error: string | null;
}

interface Adset {
  adset_id: string;
  adset_name: string;
  effective_status: string;
  spend: number;
  spend_base: number;
  base_currency: string | null;
  leads: number;
  cpl: number | null;
  currency: string | null;
  window_from: string;
  window_to: string;
  synced_at: string;
}

interface RulesInfo {
  rule: Rule | null;
  base_currency: string;
  accounts: { id: string; name: string; state: string; covers: boolean }[];
  conversion_types: { key: string; name: string }[];
  adsets: Adset[];
}

interface Form {
  integration_account_id: string;
  cpl_limit: string;
  cost_limit: string;
  time_window: RuleWindow;
  lead_types: string[];
  adset_param: string;
  enabled: boolean;
}

const toForm = (r: Rule | null, accounts: RulesInfo['accounts']): Form => ({
  integration_account_id:
    r?.integration_account_id ?? accounts.find((a) => a.covers)?.id ?? accounts[0]?.id ?? '',
  cpl_limit: r?.cpl_limit == null ? '' : String(r.cpl_limit),
  cost_limit: r?.cost_limit == null ? '' : String(r.cost_limit),
  time_window: r?.time_window ?? 'today',
  lead_types: r?.lead_types ?? ['lead', 'sale'],
  adset_param: r?.adset_param ?? 'sub_id_1',
  enabled: r?.enabled ?? true,
});

const money = (n: number | null, cur: string | null) =>
  n == null ? '–' : `${n.toFixed(2)}${cur ? ` ${cur}` : ''}`;

/** Campaign editor → Ad set rules: CPL_LIMIT and COST_LIMIT that pause Facebook ad sets. */
export function CampaignAdsetRules({ campaignId, isAdmin }: { campaignId: string | null; isAdmin: boolean }) {
  const qc = useQueryClient();
  const qk = ['adset-rules', campaignId];
  const info = useQuery({
    queryKey: qk,
    queryFn: () => api<RulesInfo>(`/campaigns/${campaignId}/adset-rules`),
    enabled: !!campaignId && isAdmin,
  });
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (info.data) setForm(toForm(info.data.rule, info.data.accounts));
  }, [info.data]);

  if (!isAdmin) return <p className="muted">Only administrators manage ad set rules.</p>;
  if (!campaignId) return <p className="muted">Save the campaign first, then add ad set rules.</p>;
  if (info.isError) return <p className="text-danger">{errorText(info.error)}</p>;
  if (!info.data || !form) return <Spinner />;
  const d = info.data;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });

  if (!d.accounts.length)
    return (
      <p className="muted">
        Ad set rules read spend from a Facebook costs account.{' '}
        <Link to="/integrations/facebook_costs">Add one</Link> first, with a token that has ads_read and
        ads_management.
      </p>
    );

  const save = async () => {
    setBusy('save');
    setErrors({});
    try {
      await api(`/campaigns/${campaignId}/adset-rules`, {
        method: 'PUT',
        body: {
          integration_account_id: form.integration_account_id,
          cpl_limit: form.cpl_limit === '' ? null : Number(form.cpl_limit),
          cost_limit: form.cost_limit === '' ? null : Number(form.cost_limit),
          time_window: form.time_window,
          lead_types: form.lead_types,
          adset_param: form.adset_param,
          enabled: form.enabled,
        },
      });
      toast.success('Ad set rule saved');
      await qc.invalidateQueries({ queryKey: qk });
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!confirm('Delete this ad set rule? Ad sets it paused stay paused.')) return;
    setBusy('delete');
    try {
      await api(`/campaigns/${campaignId}/adset-rules`, { method: 'DELETE' });
      toast.success('Ad set rule deleted');
      await qc.invalidateQueries({ queryKey: qk });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const r = await api<{ adsets: number; paused: number; failed: number; error: string | null }>(
        `/campaigns/${campaignId}/adset-rules/run`,
        { method: 'POST' },
      );
      if (r.error) toast.error(r.error);
      else
        toast.success(
          `Checked ${r.adsets} ad set(s): ${r.paused} paused${r.failed ? `, ${r.failed} could not be paused` : ''}`,
        );
      await qc.invalidateQueries({ queryKey: qk });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const resume = async (a: Adset) => {
    if (
      !confirm(
        `Turn ad set "${a.adset_name || a.adset_id}" back on? The rule leaves it running for the rest of today.`,
      )
    )
      return;
    setBusy(`resume:${a.adset_id}`);
    try {
      await api(`/campaigns/${campaignId}/adset-rules/adsets/${a.adset_id}/resume`, { method: 'POST' });
      toast.success('Ad set turned on');
      await qc.invalidateQueries({ queryKey: qk });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const currency = d.base_currency;
  const saved = d.rule;
  return (
    <div className="adset-rules">
      <p className="muted small">
        AFT pauses an ad set when its spend reaches COST_LIMIT <strong>and</strong> its cost per lead reaches
        CPL_LIMIT. With no leads, CPL counts as reached once there is spend. Leave one limit empty to use only
        the other. Limits are in AFT's base currency ({currency}); spend from ad accounts in other currencies
        is converted first. A paused ad set stays paused until an admin turns it back on.
      </p>
      <section className="form-section">
        <Field label="Facebook account" error={errors.integration_account_id}>
          <Select
            value={form.integration_account_id}
            onChange={(e) => set('integration_account_id', e.target.value)}
          >
            {d.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.state !== 'active' ? ' (disabled)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <div className="check-grid">
          <Field label={`CPL_LIMIT${currency ? ` (${currency})` : ''}`} error={errors.cpl_limit}>
            <Input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              placeholder="e.g. 2.50"
              value={form.cpl_limit}
              onChange={(e) => set('cpl_limit', e.target.value)}
            />
          </Field>
          <Field label={`COST_LIMIT${currency ? ` (${currency})` : ''}`} error={errors.cost_limit}>
            <Input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              placeholder="e.g. 3.00"
              value={form.cost_limit}
              onChange={(e) => set('cost_limit', e.target.value)}
            />
          </Field>
        </div>
        <div className="check-grid">
          <Field label="Numbers from" hint="Days in the ad account's time zone.">
            <Select
              value={form.time_window}
              onChange={(e) => set('time_window', e.target.value as RuleWindow)}
            >
              {(Object.keys(WINDOW_LABELS) as RuleWindow[]).map((w) => (
                <option key={w} value={w}>
                  {WINDOW_LABELS[w]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Ad set ID is in" hint="The click field the traffic source fills with the ad set ID.">
            <Select value={form.adset_param} onChange={(e) => set('adset_param', e.target.value)}>
              {ADSET_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="field">
          <span className="field-label">Conversions counted as leads</span>
          <div className="check-row">
            {d.conversion_types.map((t) => (
              <Checkbox
                key={t.key}
                checked={form.lead_types.includes(t.key)}
                onChange={(v) =>
                  set(
                    'lead_types',
                    v ? [...form.lead_types, t.key] : form.lead_types.filter((x) => x !== t.key),
                  )
                }
              >
                {t.name}
              </Checkbox>
            ))}
          </div>
          {errors.lead_types && <span className="field-error">{errors.lead_types}</span>}
        </div>
        <Toggle checked={form.enabled} onChange={(v) => set('enabled', v)} label="Rule is on" />
        <div className="inline-form" style={{ marginTop: 12 }}>
          <Button type="button" variant="primary" disabled={!!busy} onClick={() => void save()}>
            {busy === 'save' ? 'Saving…' : 'Save rule'}
          </Button>
          {saved && (
            <>
              <Button type="button" disabled={!!busy} onClick={() => void runNow()}>
                <Play size={14} /> {busy === 'run' ? 'Checking…' : 'Check now'}
              </Button>
              <Button type="button" variant="ghost" disabled={!!busy} onClick={() => void remove()}>
                Delete rule
              </Button>
            </>
          )}
        </div>
        {saved && (
          <p className="muted small">
            {saved.last_run_at ? `Last checked ${formatDateTime(saved.last_run_at)}.` : 'Not checked yet.'}{' '}
            <Link to={`/maintenance/adset_rules?campaign_id=${campaignId}`}>Action log</Link>
          </p>
        )}
        {saved?.last_error && <p className="text-danger small">{saved.last_error}</p>}
      </section>

      {saved && (
        <section className="form-section">
          <h3>
            Ad sets
            {d.adsets[0] && (
              <span className="muted small" style={{ fontWeight: 400, marginLeft: 8 }}>
                {d.adsets[0].window_from === d.adsets[0].window_to
                  ? d.adsets[0].window_from
                  : `${d.adsets[0].window_from} to ${d.adsets[0].window_to}`}
              </span>
            )}
          </h3>
          {!d.adsets.length ? (
            <p className="muted small">
              No ad sets with spend yet. They show here after the next check of the Facebook account.
            </p>
          ) : (
            <table className="table compact small">
              <thead>
                <tr>
                  <th>Ad set</th>
                  <th>Status</th>
                  <th className="num">Spend ({currency})</th>
                  <th className="num">Leads</th>
                  <th className="num">CPL ({currency})</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.adsets.map((a) => {
                  const over =
                    a.spend > 0 &&
                    (saved.cost_limit == null || a.spend_base >= saved.cost_limit) &&
                    (saved.cpl_limit == null || a.cpl == null || a.cpl >= saved.cpl_limit);
                  return (
                    <tr key={a.adset_id}>
                      <td>
                        {a.adset_name || a.adset_id}
                        <div className="muted mono">{a.adset_id}</div>
                      </td>
                      <td className={a.effective_status === 'ACTIVE' ? 'text-success' : 'muted'}>
                        {a.effective_status.replace(/_/g, ' ').toLowerCase() || 'unknown'}
                      </td>
                      <td
                        className={`num${saved.cost_limit != null && a.spend_base >= saved.cost_limit ? ' text-danger' : ''}`}
                      >
                        {money(a.spend_base, null)}
                        {a.currency && a.currency !== a.base_currency && (
                          <div className="muted">
                            {a.spend.toLocaleString('en-US', { maximumFractionDigits: 2 })} {a.currency}
                          </div>
                        )}
                      </td>
                      <td className="num">{a.leads}</td>
                      <td
                        className={`num${saved.cpl_limit != null && a.spend > 0 && (a.cpl == null || a.cpl >= saved.cpl_limit) ? ' text-danger' : ''}`}
                      >
                        {a.cpl == null ? (a.spend > 0 ? '∞' : '–') : money(a.cpl, null)}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {a.effective_status === 'PAUSED' ? (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={!!busy}
                            onClick={() => void resume(a)}
                            title="Turn this ad set back on in Facebook"
                          >
                            <RotateCcw size={14} />{' '}
                            {busy === `resume:${a.adset_id}` ? 'Turning on…' : 'Turn on'}
                          </Button>
                        ) : over && a.effective_status === 'ACTIVE' ? (
                          <span className="muted">over limits</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
