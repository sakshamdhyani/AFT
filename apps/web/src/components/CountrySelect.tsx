import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { COUNTRIES, countryName } from '../lib/countries';

/** Multi-select of countries shown as chips, with type-to-search. */
export function CountrySelect({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return COUNTRIES.filter(
      (c) =>
        !value.includes(c.code) && (!s || c.name.toLowerCase().includes(s) || c.code.toLowerCase() === s),
    ).slice(0, 50);
  }, [q, value]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const add = (code: string) => {
    onChange([...value, code]);
    setQ('');
    setHi(0);
  };

  return (
    <div className="combo" ref={box}>
      <div className="combo-control input chips">
        {value.map((c) => (
          <span key={c} className="chip" title={countryName(c)}>
            {c}
            <button
              type="button"
              aria-label={`Remove ${countryName(c)}`}
              onClick={() => onChange(value.filter((x) => x !== c))}
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          className="combo-input"
          aria-label="Countries"
          placeholder={value.length ? '' : 'All countries'}
          value={q}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, list.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const c = list[hi];
              if (c) add(c.code);
            } else if (e.key === 'Backspace' && !q && value.length) {
              onChange(value.slice(0, -1));
            } else if (e.key === 'Escape') setOpen(false);
          }}
        />
      </div>
      {open && list.length > 0 && (
        <div className="combo-menu" role="listbox">
          {list.map((c, i) => (
            <div
              key={c.code}
              role="option"
              aria-selected={false}
              className={`combo-item ${i === hi ? 'hi' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => add(c.code)}
            >
              <span className="muted code-col">{c.code}</span> {c.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
