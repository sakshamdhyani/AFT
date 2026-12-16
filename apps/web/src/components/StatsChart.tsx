import { useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MetricInfo } from '../api/entities';
import { formatMetric, toNumber } from '../grid/format';

/** Series colours, in the order of the reference dashboard tiles. */
export const SERIES_COLORS = [
  '#2f6fde',
  '#7c4ddb',
  '#c2185b',
  '#8a8f2a',
  '#e07b25',
  '#1f9e8f',
  '#1aa6c8',
  '#d4c13a',
  '#e86a5c',
  '#7aa2ff',
  '#4cc15a',
  '#b07cc6',
];

/** The same hues darkened for tiles with white text on them (WCAG AA contrast). */
export const TILE_COLORS = [
  '#2f6fde',
  '#7c4ddb',
  '#c2185b',
  '#737823',
  '#ae5f1c',
  '#198175',
  '#137e97',
  '#7f7322',
  '#b95449',
  '#5571b2',
  '#33833d',
  '#8c639e',
];

/**
 * Area/line chart with two Y axes: counts and percentages on the left, money on the right
 * (docs/AFT-UI-spec.md §2.7). The legend toggles each series.
 */
export function StatsChart({
  data,
  xKey,
  xLabel,
  metrics,
  height = 300,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  xLabel?: (v: unknown) => string;
  metrics: MetricInfo[];
  height?: number;
}) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const rows = data.map((r) => {
    const o: Record<string, unknown> = { __x: xLabel ? xLabel(r[xKey]) : r[xKey] };
    for (const m of metrics) o[m.key] = toNumber(r[m.key]) ?? 0;
    return o;
  });
  const hasMoney = metrics.some((m) => m.format === 'money' && !off.has(m.key));
  const hasVolume = metrics.some((m) => m.format !== 'money' && !off.has(m.key));
  const byKey = new Map(metrics.map((m) => [m.key, m]));
  return (
    <div className="stats-chart">
      <div className="chart-legend" role="group" aria-label="Chart series">
        {metrics.map((m, i) => (
          <button
            key={m.key}
            type="button"
            className={`legend-item ${off.has(m.key) ? 'off' : ''}`}
            aria-pressed={!off.has(m.key)}
            onClick={() => {
              const n = new Set(off);
              if (n.has(m.key)) n.delete(m.key);
              else n.add(m.key);
              setOff(n);
            }}
          >
            <span className="legend-swatch" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
            {m.label}
          </button>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="__x"
            tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
            stroke="var(--border)"
            minTickGap={16}
          />
          <YAxis
            yAxisId="left"
            hide={!hasVolume}
            tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
            stroke="var(--border)"
            width={48}
            label={{
              value: 'Volume or %',
              angle: -90,
              position: 'insideLeft',
              fill: 'var(--text-muted)',
              fontSize: 11,
            }}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            hide={!hasMoney}
            tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
            stroke="var(--border)"
            width={56}
            label={{
              value: 'USD',
              angle: 90,
              position: 'insideRight',
              fill: 'var(--text-muted)',
              fontSize: 11,
            }}
          />
          <Tooltip
            contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6 }}
            labelStyle={{ color: 'var(--text)' }}
            formatter={(v, name) => {
              const m = byKey.get(String(name));
              return [m ? formatMetric(v, m) : String(v), m?.label ?? String(name)];
            }}
          />
          {metrics.map((m, i) => {
            const color = SERIES_COLORS[i % SERIES_COLORS.length];
            const axis = m.format === 'money' ? 'right' : 'left';
            return i === 0 ? (
              <Area
                key={m.key}
                yAxisId={axis}
                type="monotone"
                dataKey={m.key}
                stroke={color}
                fill={color}
                fillOpacity={0.18}
                strokeWidth={2}
                hide={off.has(m.key)}
                isAnimationActive={false}
              />
            ) : (
              <Line
                key={m.key}
                yAxisId={axis}
                type="monotone"
                dataKey={m.key}
                stroke={color}
                strokeWidth={2}
                dot={false}
                hide={off.has(m.key)}
                isAnimationActive={false}
              />
            );
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
