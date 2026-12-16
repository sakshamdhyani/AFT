import type { MetricInfo } from '../api/entities';

const nf = new Map<number, Intl.NumberFormat>();
function fmt(decimals: number): Intl.NumberFormat {
  let f = nf.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    nf.set(decimals, f);
  }
  return f;
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Formats a metric value: counts, percents and money (USD until Settings → currency lands). */
export function formatMetric(v: unknown, m: Pick<MetricInfo, 'format' | 'decimals'>): string {
  const n = toNumber(v);
  if (n === null) return '—';
  const s = fmt(m.decimals).format(Math.abs(n));
  const sign = n < 0 ? '-' : '';
  if (m.format === 'money') return `${sign}$${s}`;
  if (m.format === 'percent') return `${sign}${s}%`;
  return `${sign}${s}`;
}

/** CSS class for green/red values. */
export function metricTone(v: unknown, m: Pick<MetricInfo, 'colorize'>): string {
  const n = toNumber(v);
  if (n === null || !m.colorize) return '';
  if (m.colorize === 'sign') return n > 0 ? 'pos' : n < 0 ? 'neg' : '';
  return n > 0 ? 'pos' : '';
}

export function formatDateTime(v: unknown): string {
  if (typeof v !== 'string' || !v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString();
}

/** RFC 4180 CSV. */
export function toCsv(header: string[], rows: unknown[][]): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    // Spreadsheet formula injection: text starting with = + - @ is prefixed (numbers are left alone).
    if (/^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s))) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}

export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
