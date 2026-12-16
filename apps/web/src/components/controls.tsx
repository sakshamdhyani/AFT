import { Check, Copy } from 'lucide-react';
import { useState, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { toast } from '../lib/toast';

/** Underlined tabs (Offer modal: Main / Settings / Values / Notes). */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: T; label: string; badge?: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={t.key === value}
          className={`tab ${t.key === value ? 'active' : ''}`}
          onClick={() => onChange(t.key)}
        >
          {t.label}
          {t.badge}
        </button>
      ))}
    </div>
  );
}

/** Segmented radio ("Local | Redirect | Preload | Action", "CPA | CPC", "On | Off"). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  name,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  name: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <label key={o.value} className={`segment ${o.value === value ? 'active' : ''}`}>
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** On/Off switch. */
export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  ...rest
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: ReactNode;
  'aria-label'?: string;
  indeterminate?: boolean;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = !!rest.indeterminate;
        }}
        aria-label={rest['aria-label']}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}

export function Textarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`input textarea ${className}`} {...props} />;
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied');
  } catch {
    toast.error('Could not copy; select the text and copy it by hand');
  }
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn small"
      aria-label="Copy"
      title="Copy"
      onClick={() => {
        void copyText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

/** Read-only value with a copy button. */
export function CopyField({ value }: { value: string }) {
  return (
    <div className="copy-field">
      <code>{value}</code>
      <CopyButton text={value} />
    </div>
  );
}

/** Code snippets in tabs with copy (landing "Offer link" box). */
export function CodeTabs({ snippets }: { snippets: { key: string; label: string; code: string }[] }) {
  const [tab, setTab] = useState(snippets[0]?.key ?? '');
  const cur = snippets.find((s) => s.key === tab) ?? snippets[0];
  return (
    <div className="code-tabs">
      <div className="code-tabs-head">
        <Tabs tabs={snippets.map((s) => ({ key: s.key, label: s.label }))} value={tab} onChange={setTab} />
        {cur && <CopyButton text={cur.code} />}
      </div>
      <pre className="code-block">
        <code>{cur?.code}</code>
      </pre>
    </div>
  );
}
