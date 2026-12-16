import { CalendarDays } from 'lucide-react';
import { RANGE_PRESETS, resolveRange, type RangePreset, type RangeState } from '../lib/dates';

/** Preset dropdown plus from/to dates when "Custom…" is chosen. */
export function DateRangePicker({
  value,
  onChange,
  tz,
}: {
  value: RangeState;
  onChange: (v: RangeState) => void;
  tz: string;
}) {
  const resolved = resolveRange(value, tz);
  return (
    <div className="date-range">
      <CalendarDays size={16} className="date-range-icon" />
      <select
        className="input"
        aria-label="Date range"
        value={value.preset}
        onChange={(e) => {
          const preset = e.target.value as RangePreset;
          if (preset === 'custom') {
            const cur = resolved ?? resolveRange({ preset: 'today' }, tz)!;
            onChange({ preset, from: cur.from, to: cur.to });
          } else onChange({ preset });
        }}
      >
        {RANGE_PRESETS.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </select>
      {value.preset === 'custom' && (
        <>
          <input
            type="date"
            className="input"
            aria-label="From"
            value={value.from ?? ''}
            max={value.to}
            onChange={(e) => onChange({ ...value, from: e.target.value })}
          />
          <span className="muted">–</span>
          <input
            type="date"
            className="input"
            aria-label="To"
            value={value.to ?? ''}
            min={value.from}
            onChange={(e) => onChange({ ...value, to: e.target.value })}
          />
        </>
      )}
    </div>
  );
}
