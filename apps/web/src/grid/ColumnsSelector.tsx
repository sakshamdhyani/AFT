import { GripVertical, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal';
import { Checkbox } from '../components/controls';
import { Button } from '../components/ui';
import type { ColumnDef } from './types';

/**
 * Columns selector (docs/AFT-UI-spec.md §2.2): search, select all, drag to reorder,
 * restore to default. Chosen columns come first in their order, the rest after.
 */
export function ColumnsSelector({
  all,
  selected,
  defaults,
  onApply,
  onClose,
}: {
  all: ColumnDef[];
  selected: string[];
  defaults: string[];
  onApply: (cols: string[]) => void;
  onClose: () => void;
}) {
  const byKey = useMemo(() => new Map(all.map((c) => [c.key, c])), [all]);
  const initialOrder = (sel: string[]) => [
    ...sel.filter((k) => byKey.has(k)),
    ...all.map((c) => c.key).filter((k) => !sel.includes(k)),
  ];
  const [order, setOrder] = useState<string[]>(() => initialOrder(selected));
  const [checked, setChecked] = useState<Set<string>>(() => new Set(selected.filter((k) => byKey.has(k))));
  const [q, setQ] = useState('');
  const [drag, setDrag] = useState<string | null>(null);

  const visible = order.filter((k) => {
    const c = byKey.get(k);
    return c && (!q || c.label.toLowerCase().includes(q.toLowerCase()));
  });
  const allOn = visible.length > 0 && visible.every((k) => checked.has(k));
  const someOn = visible.some((k) => checked.has(k));

  const move = (from: string, to: string) => {
    if (from === to) return;
    setOrder((o) => {
      const n = o.filter((k) => k !== from);
      n.splice(n.indexOf(to), 0, from);
      return n;
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Columns"
      width={460}
      footer={
        <>
          <Button
            variant="ghost"
            className="footer-left"
            onClick={() => {
              setOrder(initialOrder(defaults));
              setChecked(new Set(defaults));
            }}
          >
            Restore to default
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => onApply(order.filter((k) => checked.has(k)))}>
            Apply
          </Button>
        </>
      }
    >
      <div className="search-input">
        <Search size={15} />
        <input
          className="input"
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
      </div>
      <div className="col-list-head">
        <Checkbox
          checked={allOn}
          indeterminate={!allOn && someOn}
          onChange={(on) =>
            setChecked((s) => {
              const n = new Set(s);
              for (const k of visible) {
                if (on) n.add(k);
                else n.delete(k);
              }
              return n;
            })
          }
        >
          Select all
        </Checkbox>
        <span className="muted">{checked.size} selected</span>
      </div>
      <ul className="col-list">
        {visible.map((k) => {
          const c = byKey.get(k)!;
          return (
            <li
              key={k}
              draggable={!q}
              onDragStart={() => setDrag(k)}
              onDragOver={(e) => {
                e.preventDefault();
                if (drag) move(drag, k);
              }}
              onDragEnd={() => setDrag(null)}
              className={drag === k ? 'dragging' : ''}
            >
              {!q && <GripVertical size={14} className="grip" />}
              <Checkbox
                checked={checked.has(k)}
                onChange={(on) =>
                  setChecked((s) => {
                    const n = new Set(s);
                    if (on) n.add(k);
                    else n.delete(k);
                    return n;
                  })
                }
              >
                {c.label}
                {c.custom && <span className="muted"> Custom</span>}
              </Checkbox>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
