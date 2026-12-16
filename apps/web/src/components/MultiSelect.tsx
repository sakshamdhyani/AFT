import { ChevronDown, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Option } from '../api/entities';

/** Dropdown of checkboxes with a search box; empty value means "all". */
export function MultiSelect({
  value,
  onChange,
  options,
  allLabel,
  ariaLabel,
  onSearch,
  width = 220,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  options: Option[];
  allLabel: string;
  ariaLabel: string;
  onSearch?: (q: string) => void;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const names = useRef(new Map<string, string>());
  for (const o of options) names.current.set(o.id, o.name);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => o.name.toLowerCase().includes(s)) : options;
  }, [options, q]);

  const label = !value.length
    ? allLabel
    : value.length === 1
      ? (names.current.get(value[0]!) ?? `#${value[0]}`)
      : `${value.length} selected`;

  return (
    <div className="multi-select" ref={box} style={{ width }}>
      <button
        type="button"
        className="input multi-select-btn"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="grow ellipsis">{label}</span>
        {value.length > 0 && (
          <span
            role="button"
            tabIndex={0}
            aria-label={`Clear ${ariaLabel}`}
            className="multi-clear"
            onClick={(e) => {
              e.stopPropagation();
              onChange([]);
            }}
            onKeyDown={(e) => e.key === 'Enter' && onChange([])}
          >
            <X size={14} />
          </span>
        )}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="multi-pop" role="listbox" aria-multiselectable="true">
          <input
            className="input"
            autoFocus
            placeholder="Search"
            aria-label={`Search ${ariaLabel}`}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              onSearch?.(e.target.value);
            }}
          />
          <div className="multi-list">
            {shown.map((o) => {
              const on = value.includes(o.id);
              return (
                <label key={o.id} className="multi-option">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}
                  />
                  <span className="ellipsis">{o.name}</span>
                </label>
              );
            })}
            {!shown.length && (
              <div className="muted small" style={{ padding: 8 }}>
                Nothing found
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
