import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { Checkbox } from '../../components/controls';

/** Active conversion statuses (built-in and custom) for S2S pickers. */
export const useStatusOptions = () =>
  useQuery({
    queryKey: ['conversion-types', 'options'],
    queryFn: () =>
      api<{ items: { key: string; name: string }[] }>('/conversion-types/options').then((r) => r.items),
    staleTime: 60_000,
  });

/** Checkboxes for the statuses an S2S postback is sent for. */
export function StatusChecks({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const opts = useStatusOptions();
  return (
    <div className="check-row choice-chips">
      {(opts.data ?? []).map((s) => (
        <Checkbox
          key={s.key}
          checked={value.includes(s.key)}
          onChange={(on) => onChange(on ? [...value, s.key] : value.filter((x) => x !== s.key))}
        >
          {s.name}
        </Checkbox>
      ))}
    </div>
  );
}

export const formatStatusMap = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');

export function parseStatusMap(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split(',')) {
    const [k, ...rest] = part.split('=');
    const key = k?.trim().toLowerCase();
    const val = rest.join('=').trim();
    if (key && val) out[key] = val.slice(0, 100);
  }
  return out;
}

/** "sale=Purchase, lead=Lead": the {status} value sent for each status (docs/build/05 §5a). */
export function StatusMapInput({
  value,
  onChange,
}: {
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
}) {
  const [text, setText] = useState(formatStatusMap(value));
  const formatted = formatStatusMap(value);
  useEffect(() => setText(formatted), [formatted]);
  return (
    <input
      className="input"
      aria-label="Status names sent"
      placeholder="sale=Purchase, lead=Lead"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(parseStatusMap(text))}
    />
  );
}
