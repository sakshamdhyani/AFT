import { useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Textarea } from '../../components/controls';
import { Button, PageHeader } from '../../components/ui';
import { toast } from '../../lib/toast';

interface ImportResult {
  summary: Record<string, number>;
  results: { line: number; subid: string; result: string; message: string }[];
}

const GOOD = new Set(['created', 'updated', 'duplicate']);

/** Maintenance → Import conversions (docs/build/05 §10). */
export function ImportConversionsPage() {
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ImportResult | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();

  const run = async () => {
    setBusy(true);
    try {
      const r = await api<ImportResult>('/maintenance/import-conversions', { method: 'POST', body: { csv } });
      setRes(r);
      void qc.invalidateQueries();
      toast.success(`${r.results.length} row(s) processed`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const rows = res?.results.filter((r) => !onlyErrors || !GOOD.has(r.result)) ?? [];
  return (
    <>
      <PageHeader title="Import conversions" />
      <p className="muted">
        One conversion per line: <code>subid,status,payout,tid,date</code> (header optional). Rows go through
        the same steps as a postback, so you can also use this to change a status, for example to mark sales
        rejected.
      </p>
      <Textarea
        rows={10}
        aria-label="Conversions CSV"
        className="mono"
        placeholder={
          'subid,status,payout,tid,date\n002S0PERC152VSYX,sale,12.50,,\n002S0PESAF0VVSJ5,rejected,,,'
        }
        value={csv}
        onChange={(e) => setCsv(e.target.value)}
      />
      <div className="toolbar" style={{ marginTop: 10 }}>
        <Button variant="primary" disabled={!csv.trim() || busy} onClick={() => void run()}>
          {busy ? 'Importing…' : 'Import'}
        </Button>
        <Button onClick={() => fileRef.current?.click()}>
          <Upload size={15} /> Load CSV file
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) return toast.error('The file is larger than 5 MB');
            setCsv(await file.text());
          }}
        />
      </div>
      {res && (
        <>
          <div className="import-summary">
            {Object.entries(res.summary).map(([k, v]) => (
              <span key={k} className={`badge ${GOOD.has(k) ? 'badge-ok' : 'badge-warn'}`}>
                {k.replace(/_/g, ' ')}: {v}
              </span>
            ))}
            <label className="small muted">
              <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} />{' '}
              Only rows with problems
            </label>
          </div>
          <table className="table grid">
            <thead>
              <tr>
                <th style={{ width: 70 }}>Line</th>
                <th style={{ width: 190 }}>Subid</th>
                <th style={{ width: 160 }}>Result</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.line}>
                  <td className="muted">{r.line}</td>
                  <td className="mono small">{r.subid}</td>
                  <td className={GOOD.has(r.result) ? 'text-ok' : 'text-danger'}>
                    {r.result.replace(/_/g, ' ')}
                  </td>
                  <td>{r.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
