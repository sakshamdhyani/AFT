import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { Toggle } from '../../components/controls';
import { Button, Field, Input, PageHeader, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { toast } from '../../lib/toast';

interface RulesSettings {
  enabled: boolean;
  interval_min: number;
  next_run_at: string | null;
  telegram_chat_id: string;
  telegram_token_set: boolean;
  telegram_token_readable: boolean;
  base_currency: string;
  manual_rates: Record<string, number>;
  fetched_currencies: string[];
}

interface RateRow {
  cur: string;
  rate: string;
}
const toRows = (m: Record<string, number>): RateRow[] =>
  Object.entries(m).map(([cur, rate]) => ({ cur, rate: String(rate) }));
const rowsKey = (rows: RateRow[]) =>
  JSON.stringify(rows.filter((r) => r.cur.trim()).map((r) => [r.cur.trim().toUpperCase(), Number(r.rate)]));

/** Settings → Rules and alerts: how often ad set rules run, and the Telegram bot that sends alerts. */
export function RulesSettingsPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['settings', 'rules'],
    queryFn: () => api<RulesSettings>('/settings/rules'),
  });
  const [enabled, setEnabled] = useState(true);
  const [interval, setIntervalMin] = useState('20');
  const [chatId, setChatId] = useState('');
  const [token, setToken] = useState('');
  const [rates, setRates] = useState<RateRow[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!q.data) return;
    setEnabled(q.data.enabled);
    setIntervalMin(String(q.data.interval_min));
    setChatId(q.data.telegram_chat_id);
    setToken('');
    setRates(toRows(q.data.manual_rates));
  }, [q.data]);

  if (q.isError) return <p className="text-danger">{errorText(q.error)}</p>;
  if (!q.data) return <Spinner />;
  const d = q.data;
  const dirty =
    enabled !== d.enabled ||
    interval !== String(d.interval_min) ||
    chatId !== d.telegram_chat_id ||
    token !== '' ||
    rowsKey(rates) !== rowsKey(toRows(d.manual_rates));

  const save = async (removeToken = false) => {
    setBusy('save');
    setErrors({});
    try {
      const next = await api<RulesSettings>('/settings/rules', {
        method: 'PUT',
        body: {
          enabled,
          interval_min: Number(interval),
          telegram_chat_id: chatId.trim(),
          telegram_bot_token: removeToken ? null : token.trim(),
          manual_rates: Object.fromEntries(
            rates.filter((r) => r.cur.trim()).map((r) => [r.cur.trim().toUpperCase(), Number(r.rate)]),
          ),
        },
      });
      qc.setQueryData(['settings', 'rules'], next);
      toast.success(removeToken ? 'Bot token removed' : 'Settings saved');
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    try {
      await api('/settings/rules/test-telegram', { method: 'POST' });
      toast.success('Test message sent');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader title="Rules and alerts">
        <Button variant="primary" disabled={!dirty || !!busy} onClick={() => void save()}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </Button>
      </PageHeader>
      <div className="settings-card">
        <h2 className="section-title">Ad set rules</h2>
        <p className="muted small">
          Each campaign's <strong>Ad set rules</strong> tab sets CPL_LIMIT and COST_LIMIT. On every check AFT
          reads ad set spend from Facebook, counts leads from postbacks, and pauses ad sets past their limits.
          Past actions are in <Link to="/maintenance/adset_rules">Maintenance → Ad set rule actions</Link>.
        </p>
        <Toggle checked={enabled} onChange={setEnabled} label="Check ad set rules" />
        <Field
          label="Check every (minutes)"
          error={errors.interval_min}
          hint={
            d.enabled && d.next_run_at
              ? `Next check ${formatDateTime(d.next_run_at)}.`
              : 'From 5 to 1440 minutes.'
          }
        >
          <Input
            type="number"
            min={5}
            max={1440}
            style={{ maxWidth: 140 }}
            value={interval}
            onChange={(e) => setIntervalMin(e.target.value)}
          />
        </Field>
      </div>

      <div className="settings-card">
        <h2 className="section-title">Ad account currencies</h2>
        <p className="muted small">
          CPL_LIMIT and COST_LIMIT are in AFT's base currency, <strong>{d.base_currency}</strong>. Spend from
          ad accounts in other currencies (VND, INR…) is converted before it is compared. Daily ECB rates
          cover{' '}
          {d.fetched_currencies.length
            ? d.fetched_currencies.join(', ')
            : 'nothing yet (the worker fetches them)'}
          . For any other currency, add its rate here; an ad account with no rate is not checked, and its rule
          shows the error. These rates also convert payouts and imported costs.
        </p>
        <table className="table compact small" style={{ maxWidth: 520 }}>
          <thead>
            <tr>
              <th style={{ width: 120 }}>Currency</th>
              <th>Value of 1 unit in {d.base_currency}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rates.map((r, i) => (
              <tr key={i}>
                <td>
                  <Input
                    aria-label="Currency code"
                    maxLength={3}
                    placeholder="VND"
                    value={r.cur}
                    onChange={(e) =>
                      setRates(
                        rates.map((x, j) => (j === i ? { ...x, cur: e.target.value.toUpperCase() } : x)),
                      )
                    }
                  />
                </td>
                <td>
                  <Input
                    aria-label={`Value of 1 ${r.cur || 'unit'} in ${d.base_currency}`}
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0.0000393"
                    value={r.rate}
                    onChange={(e) =>
                      setRates(rates.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))
                    }
                  />
                </td>
                <td>
                  <Button variant="ghost" onClick={() => setRates(rates.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {Object.entries(errors)
          .filter(([k]) => k.startsWith('manual_rates'))
          .map(([k, v]) => (
            <p key={k} className="field-error">
              {v}
            </p>
          ))}
        <Button onClick={() => setRates([...rates, { cur: '', rate: '' }])}>Add rate</Button>
      </div>

      <div className="settings-card">
        <h2 className="section-title">Telegram alerts</h2>
        <p className="muted small">
          One bot sends every alert. Create it with @BotFather, add it to your group or channel, then paste
          its token and the chat ID here (group IDs start with -100).
        </p>
        <Field
          label="Bot token"
          error={errors.telegram_bot_token}
          hint={
            d.telegram_token_set
              ? d.telegram_token_readable
                ? 'A token is saved. Leave this empty to keep it.'
                : 'The saved token cannot be read (the encryption key changed). Enter it again.'
              : 'No token saved yet.'
          }
        >
          <Input
            type="password"
            autoComplete="off"
            placeholder={d.telegram_token_set ? '•••••••• (saved)' : '123456:ABC-DEF…'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        <Field label="Chat ID" error={errors.telegram_chat_id}>
          <Input
            placeholder="-1001234567890"
            style={{ maxWidth: 260 }}
            value={chatId}
            onChange={(e) => setChatId(e.target.value)}
          />
        </Field>
        <div className="inline-form">
          <Button
            disabled={!!busy || dirty || !d.telegram_token_set || !d.telegram_chat_id}
            title={dirty ? 'Save first' : undefined}
            onClick={() => void test()}
          >
            <Send size={14} /> {busy === 'test' ? 'Sending…' : 'Send test message'}
          </Button>
          {d.telegram_token_set && (
            <Button
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                if (confirm('Remove the bot token? Alerts stop until a new one is saved.')) void save(true);
              }}
            >
              Remove token
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
