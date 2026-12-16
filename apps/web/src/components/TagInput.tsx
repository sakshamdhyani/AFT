import { X } from 'lucide-react';
import { useState } from 'react';

/** Free-text chips: Enter, comma or space adds the typed value; Backspace removes the last one. */
export function TagInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  lower,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  ariaLabel: string;
  /** Store values in lower case. */
  lower?: boolean;
}) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const parts = raw
      .split(/[\s,]+/)
      .map((s) => (lower ? s.trim().toLowerCase() : s.trim()))
      .filter(Boolean);
    const next = [...value];
    for (const p of parts) if (!next.some((x) => x.toLowerCase() === p.toLowerCase())) next.push(p);
    if (next.length !== value.length) onChange(next);
    setText('');
  };
  return (
    <div className="combo-control chips tag-input">
      {value.map((v) => (
        <span key={v} className="chip">
          {v}
          <button
            type="button"
            aria-label={`Remove ${v}`}
            onClick={() => onChange(value.filter((x) => x !== v))}
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        className="combo-input"
        aria-label={ariaLabel}
        value={text}
        placeholder={value.length ? '' : placeholder}
        onChange={(e) => {
          const t = e.target.value;
          if (/[\s,]$/.test(t)) add(t);
          else setText(t);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (text.trim()) add(text);
          } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => text.trim() && add(text)}
        onPaste={(e) => {
          e.preventDefault();
          add(text + e.clipboardData.getData('text'));
        }}
      />
    </div>
  );
}
