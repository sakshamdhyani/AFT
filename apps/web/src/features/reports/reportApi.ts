import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import type { MetricInfo } from '../../api/entities';

export type DimensionGroup = 'Tracking' | 'Time' | 'Geo' | 'Device' | 'Traffic' | 'Sub IDs';

export interface Dimension {
  key: string;
  label: string;
  group: DimensionGroup;
  rollup: boolean;
  entity?: string;
  time?: boolean;
}

export type DimOp =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'ends_with'
  | 'regex'
  | 'not_regex'
  | 'in'
  | 'not_in'
  | 'is_empty'
  | 'is_not_empty';
export type MetricOp = '>' | '>=' | '<' | '<=' | '=';

export interface DimFilter {
  field: string;
  op: DimOp;
  value?: string | string[];
}
export interface MetricFilter {
  metric: string;
  op: MetricOp;
  value: number;
}
export type ReportFilter = DimFilter | MetricFilter;
export const isMetricFilter = (f: ReportFilter): f is MetricFilter => 'metric' in f;

export interface ReportDefinition {
  range: { from: string; to: string; tz: string } | null;
  groupings: string[];
  metrics: string[];
  filters: ReportFilter[];
  conversion_date: 'conversion' | 'click';
  sort?: { column: string; dir: 'asc' | 'desc' } | null;
  display?: 'tree' | 'table';
}

export interface ReportResult {
  rows: Record<string, unknown>[];
  totals: Record<string, unknown>;
  total: number;
  source: 'rollup' | 'raw';
}

export const DIM_OP_LABELS: Record<DimOp, string> = {
  equals: 'equals',
  not_equals: 'does not equal',
  contains: 'contains',
  not_contains: 'does not contain',
  starts_with: 'starts with',
  ends_with: 'ends with',
  regex: 'matches regex',
  not_regex: 'does not match regex',
  in: 'is one of',
  not_in: 'is not one of',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
};

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const useDimensions = () =>
  useQuery({
    queryKey: ['reports', 'dimensions'],
    queryFn: () => api<{ items: Dimension[] }>('/reports/dimensions').then((r) => r.items),
    staleTime: Infinity,
  });

export const runReport = (definition: ReportDefinition, page = 1, perPage = 100, totals = true) =>
  api<ReportResult>('/reports/run', {
    method: 'POST',
    body: { definition, page, per_page: perPage, totals },
  });

/** Text for a dimension value. */
export function dimText(key: string, row: Record<string, unknown>): string {
  const v = row[key];
  if (v === null || v === undefined || v === '') return '—';
  if (key === 'weekday') return WEEKDAYS[Number(v) - 1] ?? String(v);
  if (key === 'hour_of_day') return `${String(v).padStart(2, '0')}:00`;
  const label = row[`${key}__label`];
  return String(label ?? v);
}

export const metricMap = (list: MetricInfo[] | undefined) => new Map((list ?? []).map((m) => [m.key, m]));

export interface SavedReport {
  id: string;
  name: string;
  definition: ReportDefinition;
  in_sidebar: boolean;
}

export const useSavedReports = (enabled = true) =>
  useQuery({
    queryKey: ['saved-reports'],
    queryFn: () => api<{ items: SavedReport[] }>('/saved-reports').then((r) => r.items),
    enabled,
    staleTime: 60_000,
  });

/** Adds empty rows for missing hours/days/hours-of-day/weekdays so charts have no gaps. */
export function fillSeries(
  rows: Record<string, unknown>[],
  key: 'hour' | 'date' | 'hour_of_day' | 'weekday' | 'month',
  range: { from: string; to: string } | null,
): Record<string, unknown>[] {
  let keys: (string | number)[] = [];
  if (key === 'hour_of_day') keys = Array.from({ length: 24 }, (_, i) => i);
  else if (key === 'weekday') keys = [1, 2, 3, 4, 5, 6, 7];
  else if (range && (key === 'date' || key === 'hour')) {
    const start = new Date(`${range.from.slice(0, 10)}T00:00:00Z`).getTime();
    const end = new Date(`${range.to.slice(0, 10)}T00:00:00Z`).getTime();
    const days = Math.round((end - start) / 86_400_000) + 1;
    if (days < 1 || days > 400 || (key === 'hour' && days > 31)) return rows;
    for (let d = 0; d < days; d++) {
      const day = new Date(start + d * 86_400_000).toISOString().slice(0, 10);
      if (key === 'date') keys.push(day);
      else for (let h = 0; h < 24; h++) keys.push(`${day} ${String(h).padStart(2, '0')}:00`);
    }
  } else return rows;
  const have = new Map(rows.map((r) => [String(r[key]), r]));
  return keys.map((k) => have.get(String(k)) ?? { [key]: k });
}
