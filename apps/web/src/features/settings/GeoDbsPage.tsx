import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, KeyRound, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, API_BASE, ApiError } from '../../api/client';
import { errorText } from '../../api/entities';
import { Tabs } from '../../components/controls';
import { Modal } from '../../components/Modal';
import { Button, Field, Input, PageHeader, Select, Spinner } from '../../components/ui';
import { formatDateTime } from '../../grid/format';
import { countryName } from '../../lib/countries';
import { toast } from '../../lib/toast';

interface GeoDbItem {
  code: string;
  name: string;
  fields: string[];
  source: 'dbip' | 'ip2location' | 'upload' | 'folder';
  folder_path: string | null;
  needs_key: boolean;
  recommended: boolean;
  paid: boolean;
  note: string;
  attribution: { text: string; url: string } | null;
  update_days: number;
  used_for: string[];
  status: 'ok' | 'no_key' | 'not_installed' | 'downloading' | 'error';
  error: string | null;
  version: string | null;
  file_path: string | null;
  file_size: number | null;
  updated_at: string | null;
  update_requested: boolean;
  has_key: boolean;
}
interface GeoDbsResponse {
  items: GeoDbItem[];
  ip_files_dir: string;
  fields: { key: string; label: string }[];
}

const STATUS: Record<GeoDbItem['status'], { label: string; cls: string }> = {
  ok: { label: 'OK', cls: 'dom-ok' },
  no_key: { label: 'No key', cls: '' },
  not_installed: { label: 'Not installed', cls: '' },
  downloading: { label: 'Downloading…', cls: 'dom-requesting_cert' },
  error: { label: 'Error', cls: 'dom-error' },
};

const FIELD_LABEL: Record<string, string> = {
  country: 'Country',
  region: 'Region',
  city: 'City',
  isp: 'ISP',
  asn: 'ASN',
  proxy: 'Proxy',
  operator: 'Mobile operators',
  connection_type: 'Connection types',
  bot: 'Bots',
};

const mb = (n: number | null) => (n ? `${(n / 1024 / 1024).toFixed(n > 10 * 1024 * 1024 ? 0 : 1)} MB` : '');

function ago(iso: string | null): string {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

const useGeoDbs = () =>
  useQuery({
    queryKey: ['geo-dbs'],
    queryFn: () => api<GeoDbsResponse>('/geo-dbs'),
    refetchInterval: (q) =>
      q.state.data?.items.some((d) => d.status === 'downloading' || d.update_requested) ? 3000 : false,
  });

/** Settings → Geo DBs (docs/AFT-UI-spec.md §4.16, §8.8): Databases | Settings | Test IP. */
export function GeoDbsPage() {
  const [tab, setTab] = useState<'dbs' | 'settings' | 'test'>('dbs');
  return (
    <>
      <PageHeader title="Geo DBs" />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'dbs', label: 'Databases' },
          { key: 'settings', label: 'Settings' },
          { key: 'test', label: 'Test IP' },
        ]}
      />
      <div style={{ marginTop: 14 }}>
        {tab === 'dbs' && <DatabasesTab />}
        {tab === 'settings' && <SettingsTab />}
        {tab === 'test' && <TestIpTab />}
      </div>
    </>
  );
}

async function uploadGeo(code: string, file: File) {
  const fd = new FormData();
  fd.append('file', file);
  const csrf = document.cookie
    .split('; ')
    .find((c) => c.startsWith('aft_csrf='))
    ?.slice(9);
  const res = await fetch(`${API_BASE}/geo-dbs/${code}/upload`, {
    method: 'POST',
    body: fd,
    credentials: 'same-origin',
    headers: csrf ? { 'X-CSRF-Token': csrf } : {},
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string } };
  if (!res.ok)
    throw new ApiError(res.status, data.error?.code ?? 'error', data.error?.message ?? 'Upload failed');
}

function DatabasesTab() {
  const dbs = useGeoDbs();
  const qc = useQueryClient();
  const [keyFor, setKeyFor] = useState<GeoDbItem | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['geo-dbs'] });

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  if (dbs.isLoading) return <Spinner />;
  const items = dbs.data?.items ?? [];
  const attributions = items.filter((d) => d.status === 'ok' && d.attribution).map((d) => d.attribution!);

  return (
    <>
      <p className="muted">
        To use your own files, copy them into <code>{dbs.data?.ip_files_dir}</code> on the server, with the
        same folders and names each time. AFT checks a new file and switches to it within about a minute.
      </p>
      <p className="muted">
        Your files answer first; the others fill in what they do not know. Free DB-IP Lite databases download
        on their own; IP2Location ones need the download token from your ip2location.com account. Updates run
        monthly (ISP and ASN twice a month).
      </p>
      <table className="table grid">
        <thead>
          <tr>
            <th>Name</th>
            <th style={{ width: 150 }}>Status</th>
            <th>Type</th>
            <th style={{ width: 140 }}>Updated</th>
            <th style={{ width: 150 }} />
          </tr>
        </thead>
        <tbody>
          {items.map((d) => (
            <tr key={d.code}>
              <td>
                <strong>{d.name}</strong>
                {d.recommended && <span className="badge badge-ok">Recommended</span>}
                {d.paid && <span className="badge">Commercial</span>}
                <div className="muted small">{d.note}</div>
                {d.folder_path && !d.file_path && <span className="geo-file">{d.folder_path}</span>}
                {d.file_path && (
                  <span className="geo-file">
                    {d.file_path} {mb(d.file_size)}
                  </span>
                )}
              </td>
              <td>
                <span className={`status-pill ${STATUS[d.status].cls}`}>
                  {d.update_requested && d.status !== 'downloading' ? 'Queued…' : STATUS[d.status].label}
                </span>
                {d.error && <div className="small text-danger break">{d.error}</div>}
                {d.used_for.length > 0 && d.status === 'ok' && (
                  <div className="small muted">
                    Answers: {d.used_for.map((f) => FIELD_LABEL[f] ?? f).join(', ')}
                  </div>
                )}
              </td>
              <td className="geo-fields">
                {d.fields.map((f) => (
                  <span key={f} className="chip">
                    {FIELD_LABEL[f] ?? f}
                  </span>
                ))}
              </td>
              <td className="small" title={formatDateTime(d.updated_at)}>
                {d.version && <div>{d.version}</div>}
                <span className="muted">{ago(d.updated_at)}</span>
              </td>
              <td className="cell-actions wide">
                {d.needs_key && (
                  <button
                    className="icon-btn tiny"
                    title={d.has_key ? 'Change key or token' : 'Add key or token'}
                    aria-label={`Key for ${d.name}`}
                    onClick={() => setKeyFor(d)}
                  >
                    <KeyRound size={14} />
                  </button>
                )}
                {d.source !== 'upload' && d.source !== 'folder' && (
                  <button
                    className="icon-btn tiny"
                    title="Update now"
                    aria-label={`Update ${d.name} now`}
                    disabled={d.status === 'downloading' || d.update_requested || (d.needs_key && !d.has_key)}
                    onClick={() =>
                      void act(() => api(`/geo-dbs/${d.code}/update`, { method: 'POST' }), 'Download queued')
                    }
                  >
                    <Download size={14} />
                  </button>
                )}
                {d.source !== 'folder' && (
                  <button
                    className="icon-btn tiny"
                    title="Upload a file (.mmdb, .bin, .zip or .gz)"
                    aria-label={`Upload a file for ${d.name}`}
                    disabled={uploading !== null}
                    onClick={() => {
                      uploadTarget.current = d.code;
                      fileInput.current?.click();
                    }}
                  >
                    {uploading === d.code ? <RefreshCw size={14} className="spin" /> : <Upload size={14} />}
                  </button>
                )}
                {d.file_path && (
                  <button
                    className="icon-btn tiny danger"
                    title="Stop using this file"
                    aria-label={`Remove ${d.name}`}
                    onClick={() => {
                      if (confirm(`Stop using ${d.name}? Lookups fall back to another database.`))
                        void act(() => api(`/geo-dbs/${d.code}/file`, { method: 'DELETE' }), 'Removed');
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
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".mmdb,.bin,.BIN,.zip,.gz"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          const code = uploadTarget.current;
          if (!file || !code) return;
          setUploading(code);
          await act(() => uploadGeo(code, file), 'File checked and installed');
          setUploading(null);
        }}
      />
      {attributions.length > 0 && (
        <p className="muted small" style={{ marginTop: 14 }}>
          {[...new Map(attributions.map((a) => [a.text, a])).values()].map((a) => (
            <span key={a.text} style={{ display: 'block' }}>
              <a href={a.url} target="_blank" rel="noreferrer">
                {a.text}
              </a>
            </span>
          ))}
        </p>
      )}
      {keyFor && <KeyModal db={keyFor} onClose={() => setKeyFor(null)} onSaved={refresh} />}
    </>
  );
}

function KeyModal({ db, onClose, onSaved }: { db: GeoDbItem; onClose: () => void; onSaved: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: string | null) => {
    setBusy(true);
    try {
      await api(`/geo-dbs/${db.code}`, { method: 'PATCH', body: { license_key: value } });
      toast.success(value ? 'Token saved: download queued' : 'Token removed');
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`${db.name}: download token`}
      width={520}
      footer={
        <>
          {db.has_key && (
            <span className="footer-left">
              <Button variant="danger" disabled={busy} onClick={() => void save(null)}>
                Remove token
              </Button>
            </span>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !key.trim()} onClick={() => void save(key.trim())}>
            Save
          </Button>
        </>
      }
    >
      <Field
        label="Download token"
        hint={
          <>
            Find it on the Download page of your{' '}
            <a href="https://www.ip2location.com/account" target="_blank" rel="noreferrer">
              ip2location.com account
            </a>
            . It is stored encrypted. {db.has_key ? 'A token is saved; enter a new one to replace it.' : ''}
          </>
        }
      >
        <Input
          autoFocus
          type="password"
          autoComplete="off"
          aria-label="Download token"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </Field>
    </Modal>
  );
}

function SettingsTab() {
  const dbs = useGeoDbs();
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['geo-dbs', 'settings'],
    queryFn: () => api<{ field_sources: Record<string, string | null> }>('/geo-dbs/settings'),
  });
  const [draft, setDraft] = useState<Record<string, string | null> | null>(null);
  const cur = draft ?? settings.data?.field_sources;
  const [saving, setSaving] = useState(false);
  if (!cur || !dbs.data) return <Spinner />;

  const save = async () => {
    setSaving(true);
    try {
      await api('/geo-dbs/settings', { method: 'PUT', body: { field_sources: cur } });
      toast.success('Settings saved');
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ['geo-dbs'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: 640 }}>
      <p className="muted">
        Choose which database answers each field. When it is not installed or does not know an IP, the other
        installed databases are asked, in the order of the Databases tab.
      </p>
      {dbs.data.fields.map((f) => {
        const options = dbs.data.items.filter((d) => d.fields.includes(f.key));
        return (
          <Field key={f.key} label={f.label}>
            <Select
              aria-label={`${f.label} source`}
              value={cur[f.key] ?? ''}
              onChange={(e) => setDraft({ ...cur, [f.key]: e.target.value || null })}
            >
              <option value="">Off</option>
              {options.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                  {d.status === 'ok' ? '' : ` (${STATUS[d.status].label.toLowerCase()})`}
                </option>
              ))}
            </Select>
          </Field>
        );
      })}
      <Button variant="primary" disabled={!draft || saving} onClick={() => void save()}>
        {saving ? 'Saving…' : 'Save'}
      </Button>
    </div>
  );
}

interface TestResponse {
  ip: string;
  details: Record<string, unknown>;
  /** File or database that gave each detail. */
  from: Record<string, string>;
  databases: { code: string; name: string; answer: Record<string, unknown>; error?: string }[];
}

const BOT_REASON: Record<string, string> = {
  ip_file: 'IP is in your bot file',
  ip_list: 'IP is in the list in Settings → Bot lists',
  ua_list: 'Browser name (user agent) of a bot',
  empty_ua: 'No user agent',
  spam_referrer: 'Spam referrer',
};

const show = (v: unknown) =>
  v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);

/** Shows what a click from this visitor would be saved with. Kept in this component only: nothing is stored. */
function TestIpTab() {
  const [ip, setIp] = useState('');
  const [ua, setUa] = useState(() => navigator.userAgent);
  const [referrer, setReferrer] = useState('');
  const [language, setLanguage] = useState(() => navigator.language);
  const [res, setRes] = useState<TestResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setRes(
        await api<TestResponse>('/geo-test', {
          method: 'POST',
          body: { ip: ip.trim(), user_agent: ua, referrer, language },
        }),
      );
    } catch (e) {
      setRes(null);
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const d = res?.details ?? {};
  const from = res?.from ?? {};
  const both = (a: unknown, b: unknown) => [a, b].filter(Boolean).join(' ');
  const country = String(d.country ?? '');
  const sections: { title: string; rows: [label: string, value: unknown, from?: string][] }[] = [
    {
      title: 'Location and internet',
      rows: [
        ['IP', res?.ip],
        ['IP version', d.isIpv6 ? 'IPv6' : 'IPv4'],
        ['Country', country && `${country} · ${countryName(country)}`, from.country],
        ['State/region', d.region, d.region ? from.country : ''],
        ['City', d.city, d.city ? from.country : ''],
        ['ISP', d.isp, from.isp],
        ['ASN', d.asn ? `AS${String(d.asn)}` : '', from.asn],
        ['Mobile operator', d.operator, from.operator],
        ['Connection type', d.connectionType],
        ['VPN/proxy', d.isProxy],
      ],
    },
    {
      title: 'Bot check',
      rows: [
        ['Is bot', d.isBot, from.bot],
        ['Reason', BOT_REASON[String(d.botReason)] ?? d.botReason],
      ],
    },
    {
      title: 'Device and browser (from the user agent)',
      rows: [
        ['Device', d.deviceType],
        ['Brand', d.deviceBrand],
        ['Model', d.deviceModel],
        ['OS', both(d.os, d.osVersion)],
        ['Browser', both(d.browser, d.browserVersion)],
        ['Language', d.language],
      ],
    },
    {
      title: 'Referrer',
      rows: [
        ['Site', d.site],
        ['Search engine', d.searchEngine],
        ['Keyword', d.seKeyword],
        ['Empty referrer', d.isEmptyReferrer],
      ],
    },
  ];
  const fields = ['country', 'region', 'city', 'isp', 'asn', 'operator', 'connection_type', 'proxy', 'bot'];

  return (
    <>
      <p className="muted">
        Paste an IP to see what AFT would find for a click from it. This is only a test: nothing is saved, and
        the result is gone when you refresh the page.
      </p>
      <form
        style={{ maxWidth: 640 }}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <div className="inline-form" style={{ marginBottom: 14 }}>
          <Input
            autoFocus
            aria-label="IP address"
            value={ip}
            onChange={(e) => setIp(e.target.value)}
            placeholder="IPv4 or IPv6, for example 49.36.0.1"
          />
          <Button variant="primary" type="submit" disabled={busy || !ip.trim()}>
            {busy ? 'Testing…' : 'Test'}
          </Button>
          {res && (
            <Button type="button" onClick={() => setRes(null)}>
              Clear
            </Button>
          )}
        </div>
        <details>
          <summary>Browser, referrer and language (optional)</summary>
          <Field
            label="User agent"
            hint="An IP does not tell the device. This is your own browser; paste another to test it."
          >
            <Input value={ua} onChange={(e) => setUa(e.target.value)} />
          </Field>
          <Field label="Referrer">
            <Input
              value={referrer}
              onChange={(e) => setReferrer(e.target.value)}
              placeholder="https://www.google.com/"
            />
          </Field>
          <Field label="Language">
            <Input value={language} onChange={(e) => setLanguage(e.target.value)} />
          </Field>
        </details>
      </form>
      {res && (
        <>
          <table className="table grid" style={{ marginTop: 14, maxWidth: 820 }}>
            <thead>
              <tr>
                <th style={{ width: 200 }}>Detail</th>
                <th>Found</th>
                <th>From</th>
              </tr>
            </thead>
            {sections.map((s) => (
              <tbody key={s.title}>
                <tr>
                  <th colSpan={3}>{s.title}</th>
                </tr>
                {s.rows.map(([label, value, source]) => (
                  <tr key={label}>
                    <td className="muted">{label}</td>
                    <td>
                      <strong>{show(value)}</strong>
                    </td>
                    <td className="muted small">{source}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <h3 style={{ marginTop: 20 }}>What each file says</h3>
          {res.databases.length ? (
            <div className="grid-wrap" tabIndex={0} role="region" aria-label="Answers by file">
              <table className="table grid">
                <thead>
                  <tr>
                    <th>File</th>
                    {fields.map((f) => (
                      <th key={f}>{FIELD_LABEL[f]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {res.databases.map((db) => (
                    <tr key={db.code}>
                      <td>
                        {db.name}
                        {db.error && <div className="small text-danger">{db.error}</div>}
                      </td>
                      {fields.map((f) => (
                        <td key={f}>{show(db.answer[f])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No geo database is installed yet.</p>
          )}
        </>
      )}
    </>
  );
}
