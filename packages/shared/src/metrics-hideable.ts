/**
 * Money metrics an admin can hide from a member (docs/build/08 §2 "Hidden metrics").
 * Hiding a metric also hides every derived metric that depends on it.
 * The full metric registry arrives in Phase 2 (task 2.2); this list is its sensitive subset.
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

/** Derived metric → the metrics it is computed from. */
export const METRIC_DEPENDENCIES: Record<string, string[]> = {
  profit_all: ['revenue_all', 'cost'],
  profit_confirmed: ['revenue_confirmed', 'cost'],
  roi_all: ['profit_all', 'cost'],
  roi_confirmed: ['profit_confirmed', 'cost'],
  epc_all: ['revenue_all'],
  epc_confirmed: ['revenue_confirmed'],
  epc_hold: ['revenue_hold'],
  epc_registration: ['revenue_registration'],
  uepc_all: ['revenue_all'],
  uepc_confirmed: ['revenue_confirmed'],
  cpc: ['cost'],
  ucpc: ['cost'],
  ecpc: ['cost'],
  cpa: ['cost'],
  cps: ['cost'],
  cpl: ['cost'],
  cpr: ['cost'],
  cpd: ['cost'],
  ecpm_all: ['profit_all'],
  ecpm_confirmed: ['profit_confirmed'],
  ec_all: ['revenue_all'],
  ec_confirmed: ['revenue_confirmed'],
};

const HIDEABLE_KEYS = new Set(HIDEABLE_METRICS.map((m) => m.key));

export function isHideableMetric(key: string): boolean {
  return HIDEABLE_KEYS.has(key);
}

/** The hidden set plus every derived metric that depends on it, transitively. */
export function expandHiddenMetrics(hidden: Iterable<string>): Set<string> {
  const out = new Set(hidden);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [metric, deps] of Object.entries(METRIC_DEPENDENCIES)) {
      if (!out.has(metric) && deps.some((d) => out.has(d))) {
        out.add(metric);
        changed = true;
      }
    }
  }
  return out;
}
