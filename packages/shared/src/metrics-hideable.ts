import { MetricRegistry } from './metrics.js';

/**
 * Money metrics an admin can hide from a member (docs/build/08 §2 "Hidden metrics").
 * Hiding a metric also hides every derived metric that depends on it.
 */
export const HIDEABLE_METRICS: { key: string; label: string }[] = [
  { key: 'cost', label: 'Cost' },
  { key: 'revenue_all', label: 'Revenue (all)' },
  { key: 'revenue_confirmed', label: 'Revenue (confirmed)' },
  { key: 'revenue_hold', label: 'Revenue (hold)' },
  { key: 'revenue_rejected', label: 'Revenue (rejected)' },
  { key: 'revenue_trash', label: 'Revenue (trash)' },
  { key: 'revenue_registration', label: 'Revenue (registration)' },
  { key: 'revenue_deposit', label: 'Revenue (deposit)' },
];

const HIDEABLE_KEYS = new Set(HIDEABLE_METRICS.map((m) => m.key));
const registry = new MetricRegistry();

export function isHideableMetric(key: string): boolean {
  return HIDEABLE_KEYS.has(key);
}

/** The hidden set plus every derived metric that depends on it, transitively. */
export function expandHiddenMetrics(hidden: Iterable<string>, reg: MetricRegistry = registry): Set<string> {
  return reg.dependents(hidden);
}
