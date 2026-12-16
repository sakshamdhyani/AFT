import { useMutation } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { Fragment, useState } from 'react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Button, PageHeader } from '../../components/ui';
import { toast } from '../../lib/toast';
import { EntityPicker } from '../catalogue/common';

interface SimClick {
  n: number;
  visitor: {
    ip: string;
    user_agent: string;
    referrer: string;
    language: string;
    country: string;
    city: string;
    isp: string;
    device_type: string;
    os: string;
    browser: string;
    is_bot: boolean;
    bot_reason: string | null;
    is_proxy: boolean;
  };
  query: Record<string, string>;
  campaign: string;
  flow: string | null;
  landing: string | null;
  offer: string | null;
  result: string;
  url: string | null;
  log: string[];
}

const FIELDS = [
  {
    key: 'ips',
    label: 'IP addresses',
    hint: 'One per line. Countries and ISPs come from the geo databases.',
  },
  { key: 'user_agents', label: 'User agents', hint: 'One per line. Leave empty for desktop Chrome.' },
  { key: 'referrers', label: 'Referrers', hint: 'Full URLs, one per line.' },
  { key: 'keywords', label: 'Keywords', hint: 'Sent in the campaign’s keyword parameter.' },
  { key: 'languages', label: 'Languages', hint: 'Accept-Language values, e.g. de-DE,de;q=0.9' },
  { key: 'sources', label: 'Sources', hint: 'Sent in the source parameter.' },
  {
    key: 'params',
    label: 'Other parameters',
    hint: 'Query strings, one per line: fbclid=abc&placement=feed',
  },
] as const;
type FieldKey = (typeof FIELDS)[number]['key'];

const split = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Maintenance → Simulate traffic: test visitors through a campaign's current routing. Value lists
 * are cycled, so click N takes line N of each list (wrapping around). Nothing is recorded.
 */
export function SimulatePage() {
  const [campaign, setCampaign] = useState<string | null>(null);
  const [count, setCount] = useState(10);
  const [host, setHost] = useState('');
  const [lists, setLists] = useState<Record<FieldKey, string>>({
    ips: '',
    user_agents: '',
    referrers: '',
    keywords: '',
    languages: '',
    sources: '',
    params: '',
  });
  const [subs, setSubs] = useState<{ n: string; values: string }[]>([{ n: '1', values: '' }]);
  const [open, setOpen] = useState<number | null>(null);
  const run = useMutation({
    mutationFn: () =>
      api<{ campaign: string; clicks: SimClick[] }>('/maintenance/simulate', {
        method: 'POST',
        body: {
          campaign_id: campaign,
          count,
          host: host.trim() || undefined,
          lists: {
            ...Object.fromEntries(FIELDS.map((f) => [f.key, split(lists[f.key])])),
            sub_ids: Object.fromEntries(
              subs.filter((s) => s.values.trim()).map((s) => [s.n, split(s.values)]),
            ),
          },
        },
      }),
    onError: (e) => toast.error(errorText(e)),
  });
  const clicks = run.data?.clicks ?? [];
  const summary = new Map<string, number>();
  for (const c of clicks) {
    const k = [c.flow ?? 'No flow', c.landing, c.offer].filter(Boolean).join(' → ');
    summary.set(k, (summary.get(k) ?? 0) + 1);
  }

  return (
    <>
      <PageHeader title="Simulate traffic" />
      <p className="muted">
        Sends test visitors through a campaign’s current flows and shows where each one goes and why. Nothing
        is recorded: no clicks, caps, bindings or postbacks.
      </p>
      <div className="sim-layout">
        <div className="sim-form">
          <label className="field">
            <span className="field-label">Campaign</span>
            <EntityPicker entity="campaigns" ariaLabel="Campaign" value={campaign} onChange={setCampaign} />
          </label>
          <div className="sim-row" style={{ gap: 12 }}>
            <label className="field" style={{ width: 120 }}>
              <span className="field-label">Clicks</span>
              <input
                className="input"
                type="number"
                min={1}
                max={500}
                value={count}
                onChange={(e) => setCount(Math.min(500, Math.max(1, Number(e.target.value) || 1)))}
              />
            </label>
            <label className="field sim-grow">
              <span className="field-label">Domain</span>
              <input
                className="input"
                placeholder="localhost"
                value={host}
                onChange={(e) => setHost(e.target.value)}
              />
            </label>
          </div>
          {FIELDS.map((f) => (
            <label key={f.key} className="field">
              <span className="field-label">{f.label}</span>
              <textarea
                className="input mono"
                rows={f.key === 'user_agents' ? 3 : 2}
                value={lists[f.key]}
                onChange={(e) => setLists({ ...lists, [f.key]: e.target.value })}
              />
              <span className="field-hint">{f.hint}</span>
            </label>
          ))}
          <div className="field">
            <span className="field-label">Sub IDs</span>
            {subs.map((s, i) => (
              <div key={i} className="sim-row" style={{ gap: 8, marginBottom: 6 }}>
                <select
                  className="input"
                  style={{ width: 110 }}
                  aria-label="Sub ID number"
                  value={s.n}
                  onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, n: e.target.value } : x)))}
                >
                  {Array.from({ length: 30 }, (_, k) => String(k + 1)).map((n) => (
                    <option key={n} value={n}>
                      sub_id_{n}
                    </option>
                  ))}
                </select>
                <input
                  className="input sim-grow"
                  placeholder="Values, comma separated"
                  value={s.values.replace(/\n/g, ', ')}
                  onChange={(e) =>
                    setSubs(
                      subs.map((x, j) =>
                        j === i ? { ...x, values: e.target.value.split(',').join('\n') } : x,
                      ),
                    )
                  }
                />
              </div>
            ))}
            <Button
              variant="ghost"
              onClick={() => setSubs([...subs, { n: String(subs.length + 1), values: '' }])}
            >
              Add sub ID
            </Button>
          </div>
          <Button variant="primary" disabled={!campaign || run.isPending} onClick={() => run.mutate()}>
            <Play size={15} /> {run.isPending ? 'Running…' : 'Run simulation'}
          </Button>
        </div>
        <div className="sim-results">
          {!run.data ? (
            <div className="empty-state">Pick a campaign and run the simulation.</div>
          ) : (
            <>
              <div className="sim-summary">
                {[...summary.entries()].map(([k, n]) => (
                  <div key={k}>
                    <strong>{n}</strong> <span className="muted">×</span> {k}
                  </div>
                ))}
              </div>
              <table className="table grid log-table">
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>#</th>
                    <th>Visitor</th>
                    <th>Flow</th>
                    <th>Landing / offer</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {clicks.map((c) => (
                    <Fragment key={c.n}>
                      <tr className="clickable" onClick={() => setOpen(open === c.n ? null : c.n)}>
                        <td className="muted">{c.n}</td>
                        <td className="small">
                          <div className="mono">{c.visitor.ip}</div>
                          <div className="muted">
                            {[c.visitor.country, c.visitor.device_type, c.visitor.os, c.visitor.browser]
                              .filter(Boolean)
                              .join(' · ')}
                            {c.visitor.is_bot && (
                              <span className="text-danger"> · bot ({c.visitor.bot_reason})</span>
                            )}
                            {c.visitor.is_proxy && <span className="tone-warn"> · proxy</span>}
                          </div>
                        </td>
                        <td>
                          {c.flow ?? <span className="muted">none</span>}
                          {c.campaign !== run.data.campaign && (
                            <div className="muted small">in {c.campaign}</div>
                          )}
                        </td>
                        <td>
                          {c.landing && <div>{c.landing}</div>}
                          {c.offer && <div>{c.offer}</div>}
                          {c.landing && !c.offer && (
                            <div className="muted small">offer is picked when the visitor clicks through</div>
                          )}
                        </td>
                        <td className="small break">
                          {c.result}
                          {c.url && <div className="mono muted">{c.url}</div>}
                        </td>
                      </tr>
                      {open === c.n && (
                        <tr>
                          <td />
                          <td colSpan={4}>
                            {Object.keys(c.query).length > 0 && (
                              <div className="mono small muted">
                                ?{new URLSearchParams(c.query).toString()}
                              </div>
                            )}
                            <pre className="traffic-lines">{c.log.join('\n')}</pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </>
  );
}
