import type { ReactNode } from 'react';
import type { GridRow, MetricInfo } from '../api/entities';

/** One column a grid can show: an entity attribute, a metric, or the profitability stripe. */
export interface ColumnDef {
  key: string;
  label: string;
  kind: 'attr' | 'metric' | 'stripe';
  metric?: MetricInfo;
  custom?: boolean;
  align?: 'left' | 'right' | 'center';
  width?: number;
  render?: (value: unknown, row: GridRow) => ReactNode;
  /** Plain value for CSV export (defaults to the raw value). */
  csv?: (value: unknown, row: GridRow) => unknown;
}

export interface AttrDef {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  width?: number;
  render?: (value: unknown, row: GridRow) => ReactNode;
  csv?: (value: unknown, row: GridRow) => unknown;
}
