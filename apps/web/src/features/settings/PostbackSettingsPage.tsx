import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { CopyField } from '../../components/controls';
import { TagInput } from '../../components/TagInput';
import { Button, Field, PageHeader, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

interface PostbackInfo {
  key: string;
  base: string;
  url: string;
  pixel: string;
  aliases: Record<string, string[]>;
  fields: string[];
  training_params: string[];
}

const MAIN_FIELDS = [
  'subid',
  'status',
  'payout',
  'currency',
  'tid',
  'cost',
  'date',
  'keyword',
  'external_id',
];

/** Settings → Postback URL (docs/build/05 §1–§2): the endpoint, its key and parameter aliases. */
export function PostbackSettingsPage() {
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: ['settings', 'postback'],
    queryFn: () => api<PostbackInfo>('/settings/postback'),
  });
  const [aliases, setAliases] = useState<Record<string, string[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (info.data) setAliases(info.data.aliases);
  }, [info.data]);

  if (info.isLoading || !info.data) return <Spinner />;
  const d = info.data;
  const dirty = JSON.stringify(aliases) !== JSON.stringify(d.aliases);
  const fields = showAll ? d.fields : d.fields.filter((f) => MAIN_FIELDS.includes(f) || aliases[f]?.length);

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const next = await api<PostbackInfo>('/settings/postback', { method: 'PATCH', body: { aliases } });
      qc.setQueryData(['settings', 'postback'], next);
      toast.success('Aliases saved');
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const rotate = async () => {
    if (!confirm('Generate a new postback key? Postbacks sent to the old URL will stop working.')) return;
    try {
      qc.setQueryData(
        ['settings', 'postback'],
        await api<PostbackInfo>('/settings/postback/rotate-key', { method: 'POST' }),
      );
      toast.success('New postback key generated');
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <>
      <PageHeader title="Postback URL">
        <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </PageHeader>
      <div className="settings-card">
        <Field
          label="Postback URL"
          hint="Give this URL to affiliate networks. GET and POST (form or JSON) both work."
        >
          <CopyField value={d.url} />
        </Field>
        <Field label="Pixel for local landing pages">
          <CopyField value={d.pixel} />
        </Field>
        <div className="inline-form">
          <Field label="Postback key">
            <CopyField value={d.key} />
          </Field>
          <Button onClick={() => void rotate()} className="align-end">
            <RefreshCw size={15} /> Generate new key
          </Button>
        </div>
        <p className="muted small">
          Required: <code>subid</code> and <code>status</code>. Optional: <code>payout</code> (may be
          negative), <code>currency</code>, <code>tid</code> (one click, many conversions), <code>cost</code>,{' '}
          <code>date</code>, <code>sub_id_1…30</code>, <code>keyword</code>, <code>external_id</code>,{' '}
          <code>return</code> (text answered instead of OK). Status training params:{' '}
          {d.training_params
            .map((p) => <code key={p}>{p}</code>)
            .reduce<React.ReactNode[]>((a, c, i) => (i ? [...a, ', ', c] : [c]), [])}
          .
        </p>
      </div>

      <h2 className="section-title">Parameter aliases</h2>
      <p className="muted">
        Other names a network may use for a field, e.g. <code>clickid</code> for <code>subid</code>. Names are
        not case sensitive.
      </p>
      <table className="table alias-table">
        <tbody>
          {fields.map((f) => (
            <tr key={f}>
              <td className="mono" style={{ width: 160 }}>
                {f}
              </td>
              <td>
                <TagInput
                  ariaLabel={`Aliases for ${f}`}
                  value={aliases[f] ?? []}
                  onChange={(v) => setAliases((a) => ({ ...a, [f]: v }))}
                  placeholder="Add a name…"
                />
                {errors[f] && <span className="field-error">{errors[f]}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="link small" onClick={() => setShowAll(!showAll)}>
        {showAll ? 'Show main fields only' : 'Show all fields (sub_id_1…30, creative_id, ad_campaign_id)'}
      </button>
    </>
  );
}
