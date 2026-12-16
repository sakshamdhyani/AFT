import { ChevronDown, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; minWidth: number } | null>(
    null,
  );
  const names = useRef(new Map<string, string>());
  for (const o of options) names.current.set(o.id, o.name);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !pop.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // The list floats over scroll areas: placed under the button, or above it when short of room.
  // Inside a dialog it renders into the dialog, which only lets clicks through to its own content;
  // the dialog's transform makes it the frame for fixed positioning there.
  const host = () => (box.current?.closest('[role="dialog"]') as HTMLElement | null) ?? document.body;
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = box.current?.getBoundingClientRect();
      if (!b) return;
      const h = host();
      const o =
        h === document.body
          ? { x: 0, y: 0, height: window.innerHeight }
          : (() => {
              const r = h.getBoundingClientRect();
              return { x: r.left + h.clientLeft, y: r.top + h.clientTop, height: h.clientHeight };
            })();
      const below = window.innerHeight - b.bottom;
      setPos(
        below < 320 && b.top > below
          ? { left: b.left - o.x, bottom: o.y + o.height - b.top + 4, minWidth: b.width }
          : { left: b.left - o.x, top: b.bottom - o.y + 4, minWidth: b.width },
      );
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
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
        aria-label={ariaLabel ? `${ariaLabel}: ${label}` : undefined}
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
      {open &&
        pos &&
        createPortal(
          <div
            className="multi-pop"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
            }}
            ref={pop}
            style={pos}
            role="listbox"
            aria-multiselectable="true"
          >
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
          </div>,
          host(),
        )}
    </div>
  );
}
