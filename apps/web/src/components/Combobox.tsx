import { ChevronDown, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Option } from '../api/entities';

/**
 * "Type to search or create" combobox (docs/AFT-UI-spec.md §2.4).
 * `options` is filtered locally; `onSearch` lets the parent refetch from the server.
 */
export function Combobox({
  value,
  valueLabel,
  options,
  onChange,
  onCreate,
  onSearch,
  placeholder = 'Type to search or create',
  clearable = true,
  ariaLabel,
}: {
  value: string | null;
  /** Label for the current value when it is not in `options`. */
  valueLabel?: string | null;
  options: Option[];
  onChange: (id: string | null, option?: Option) => void;
  onCreate?: (name: string) => Promise<Option>;
  onSearch?: (q: string) => void;
  placeholder?: string;
  clearable?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const current = options.find((o) => o.id === value);
  const label = current?.name ?? valueLabel ?? (value ? `#${value}` : '');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => o.name.toLowerCase().includes(s) || o.id === s) : options;
  }, [options, q]);
  const exact = options.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());
  const canCreate = !!onCreate && q.trim() !== '' && !exact;
  const items = filtered.length + (canCreate ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => setHi(0), [q]);

  const pick = (o: Option) => {
    onChange(o.id, o);
    setOpen(false);
    setQ('');
  };
  const create = async () => {
    if (!onCreate) return;
    setBusy(true);
    try {
      pick(await onCreate(q.trim()));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="combo" ref={box}>
      <div className={`combo-control input ${open ? 'focus' : ''}`} onClick={() => input.current?.focus()}>
        <input
          ref={input}
          className="combo-input"
          aria-label={ariaLabel}
          role="combobox"
          aria-expanded={open}
          value={open ? q : label}
          placeholder={open && label ? label : placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            onSearch?.(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, items - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (hi < filtered.length) {
                const o = filtered[hi];
                if (o) pick(o);
              } else if (canCreate) void create();
            } else if (e.key === 'Escape') {
              setOpen(false);
              input.current?.blur();
            }
          }}
        />
        {clearable && value && !open && (
          <button
            type="button"
            className="combo-clear"
            aria-label="Clear"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
            }}
          >
            <X size={14} />
          </button>
        )}
        <ChevronDown size={15} className="combo-chevron" />
      </div>
      {open && (
        <div className="combo-menu" role="listbox">
          {filtered.map((o, i) => (
            <div
              key={o.id}
              role="option"
              aria-selected={o.id === value}
              className={`combo-item ${i === hi ? 'hi' : ''} ${o.id === value ? 'selected' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(o)}
            >
              {o.name}
              {o.state === 'disabled' && <span className="badge">disabled</span>}
            </div>
          ))}
          {canCreate && (
            <div
              role="option"
              aria-selected={false}
              className={`combo-item create ${hi === filtered.length ? 'hi' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(filtered.length)}
              onClick={() => void create()}
            >
              <Plus size={14} /> {busy ? 'Creating…' : `Create "${q.trim()}"`}
            </div>
          )}
          {!items && <div className="combo-empty">Nothing found</div>}
        </div>
      )}
    </div>
  );
}
