import { formulaRefs, parseFormula, type Expr } from './formula.js';

/**
 * The one metric registry behind every grid, report, dashboard tile and export (docs/build/06 §1).
 * Base metrics aggregate rollup columns; derived metrics are formulas over other metric keys.
 */
export type MetricFormat = 'number' | 'percent' | 'money';

export interface MetricDef {
  key: string;
  label: string;
  kind: 'base' | 'derived' | 'custom';
  /** base: aggregate over stats_hourly (no table alias). */
  sql?: string;
  /** derived/custom: formula over metric keys. */
  formula?: string;
  format: MetricFormat;
  decimals: number;
  colorize?: 'sign' | 'positive';
  description?: string;
}

/** What the registry needs to know about a conversion type (02 §5 conversion_types). */
export interface ConversionTypeInfo {
  key: string;
  name: string;
  in_conversions: boolean;
  in_revenue: boolean;
  revenue_bucket: string;
  is_builtin: boolean;
}

export const BUILTIN_CONVERSION_TYPES: ConversionTypeInfo[] = [
  {
    key: 'sale',
    name: 'Sales',
    in_conversions: true,
    in_revenue: true,
    revenue_bucket: 'confirmed',
    is_builtin: true,
  },
  {
    key: 'lead',
    name: 'Leads',
    in_conversions: true,
    in_revenue: true,
    revenue_bucket: 'hold',
    is_builtin: true,
  },
  {
    key: 'rejected',
    name: 'Rejected',
    in_conversions: false,
    in_revenue: false,
    revenue_bucket: 'rejected',
    is_builtin: true,
  },
  {
    key: 'registration',
    name: 'Registrations',
    in_conversions: true,
    in_revenue: true,
    revenue_bucket: 'registration',
    is_builtin: true,
  },
  {
    key: 'deposit',
    name: 'Deposits',
    in_conversions: true,
    in_revenue: true,
    revenue_bucket: 'deposit',
    is_builtin: true,
  },
  {
    key: 'trash',
    name: 'Trash',
    in_conversions: false,
    in_revenue: false,
    revenue_bucket: 'trash',
    is_builtin: true,
  },
  {
    key: 'upsell',
    name: 'Upsell',
    in_conversions: true,
    in_revenue: true,
    revenue_bucket: 'confirmed',
    is_builtin: true,
  },
];

const sumCol = (c: string) => `sum(${c})`;
const sumConv = (k: string) => `coalesce((conv->>'${k}')::bigint, 0)`;
const sumRev = (k: string) => `coalesce((revenue->>'${k}')::numeric, 0)`;
const SAFE_KEY = /^[a-z][a-z0-9_]*$/;
/** Rollup revenue key for CPC offer payouts (not a conversion type). */
export const CPC_KEY = 'cpc';

const BUCKETS: { bucket: string; key: string; label: string }[] = [
  { bucket: 'confirmed', key: 'revenue_confirmed', label: 'Revenue (confirmed)' },
  { bucket: 'hold', key: 'revenue_hold', label: 'Revenue (hold)' },
  { bucket: 'rejected', key: 'revenue_rejected', label: 'Revenue (rejected)' },
  { bucket: 'trash', key: 'revenue_trash', label: 'Revenue (trash)' },
  { bucket: 'registration', key: 'revenue_registration', label: 'Revenue (registration)' },
  { bucket: 'deposit', key: 'revenue_deposit', label: 'Revenue (deposit)' },
];

function sumOf(parts: string[]): string {
  return parts.length ? `sum(${parts.join(' + ')})` : '0';
}

function baseMetrics(types: ConversionTypeInfo[]): MetricDef[] {
  const safe = types.filter((t) => SAFE_KEY.test(t.key));
  const n = (key: string, label: string, sql: string): MetricDef => ({
    key,
    label,
    kind: 'base',
    sql,
    format: 'number',
    decimals: 0,
  });
  const m = (key: string, label: string, sql: string, decimals = 2): MetricDef => ({
    key,
    label,
    kind: 'base',
    sql,
    format: 'money',
    decimals,
  });
  const out: MetricDef[] = [
    n('clicks', 'Clicks', sumCol('clicks')),
    n('uc_campaign', 'UC (campaign)', sumCol('uniq_campaign')),
    n('uc_flow', 'UC (flow)', sumCol('uniq_flow')),
    n('uc_global', 'UC (global)', sumCol('uniq_global')),
    n('bots', 'Bots', sumCol('bots')),
    n('proxies', 'Proxies', sumCol('proxies')),
    n('empty_referrers', 'Empty referrers', sumCol('empty_referrers')),
    n('lp_views', 'LP views', sumCol('lp_views')),
    n('lp_clicks', 'LP clicks', sumCol('lp_clicks')),
    n('conversions', 'Conv.', sumOf(safe.filter((t) => t.in_conversions).map((t) => sumConv(t.key)))),
    m('cost', 'Cost', sumCol('cost'), 2),
    m(
      'revenue_all',
      'Revenue (all)',
      sumOf([...safe.filter((t) => t.in_revenue).map((t) => sumRev(t.key)), sumRev(CPC_KEY)]),
    ),
    ...BUCKETS.map((b) =>
      m(
        b.key,
        b.label,
        sumOf([
          ...safe.filter((t) => t.in_revenue && t.revenue_bucket === b.bucket).map((t) => sumRev(t.key)),
          // Payout of CPC offers is counted on each click as confirmed revenue.
          ...(b.bucket === 'confirmed' ? [sumRev(CPC_KEY)] : []),
        ]),
      ),
    ),
  ];
  for (const t of safe) {
    out.push({
      ...n(`conv_${t.key}`, t.name, `sum(${sumConv(t.key)})`),
      kind: t.is_builtin ? 'base' : 'custom',
    });
    if (!t.is_builtin)
      out.push({ ...m(`rev_${t.key}`, `${t.name} (revenue)`, `sum(${sumRev(t.key)})`), kind: 'custom' });
  }
  return out;
}

const D = (
  key: string,
  label: string,
  formula: string,
  format: MetricFormat,
  decimals = 2,
  colorize?: MetricDef['colorize'],
  description?: string,
): MetricDef => ({ key, label, kind: 'derived', formula, format, decimals, colorize, description });

/** Derived metrics (06 §1). Percentages are 0–100. */
export const DERIVED_METRICS: MetricDef[] = [
  D('uc_campaign_pct', 'UC (campaign) %', 'uc_campaign / clicks * 100', 'percent'),
  D('uc_flow_pct', 'UC (flow) %', 'uc_flow / clicks * 100', 'percent'),
  D('uc_global_pct', 'UC (global) %', 'uc_global / clicks * 100', 'percent'),
  D('bot_pct', 'Bot %', 'bots / clicks * 100', 'percent'),
  D('profit_all', 'Profit/Loss (all)', 'revenue_all - cost', 'money', 2, 'sign'),
  D('profit_confirmed', 'Profit/Loss (confirmed)', 'revenue_confirmed - cost', 'money', 2, 'sign'),
  D('roi_all', 'ROI (all)', 'profit_all / cost * 100', 'percent', 2, 'sign'),
  D('roi_confirmed', 'ROI (confirmed)', 'profit_confirmed / cost * 100', 'percent', 2, 'sign'),
  D('cr', 'CR', 'conversions / clicks * 100', 'percent', 2, undefined, 'Conversion rate'),
  D('cr_sales', 'CR (sales)', 'conv_sale / clicks * 100', 'percent', 2, undefined, 'Conversion rate'),
  D('cr_deposits', 'CR (deposits)', 'conv_deposit / clicks * 100', 'percent'),
  D('cr_hold', 'CR (hold)', 'conv_lead / clicks * 100', 'percent'),
  D('cr_registrations', 'CR (registrations)', 'conv_registration / clicks * 100', 'percent'),
  D('ucr', 'uCR', 'conv_registration / uc_campaign * 100', 'percent'),
  D('approve_pct', 'Approve %', 'conv_sale / (conv_sale + conv_lead + conv_rejected) * 100', 'percent'),
  D('epc_all', 'EPC (all)', 'revenue_all / clicks', 'money', 4),
  D('epc_confirmed', 'EPC (confirmed)', 'revenue_confirmed / clicks', 'money', 4),
  D('epc_hold', 'EPC (hold)', 'revenue_hold / clicks', 'money', 4),
  D('epc_registration', 'EPC (registration)', 'revenue_registration / clicks', 'money', 4),
  D('uepc_all', 'uEPC (all)', 'revenue_all / uc_campaign', 'money', 4),
  D('uepc_confirmed', 'uEPC (confirmed)', 'revenue_confirmed / uc_campaign', 'money', 4),
  D('cpc', 'CPC', 'cost / clicks', 'money', 4, undefined, 'Cost per click'),
  D('ucpc', 'uCPC', 'cost / uc_campaign', 'money', 4),
  D('ecpc', 'eCPC', 'cost / clicks * 1000', 'money', 4),
  D('cpa', 'CPA', 'cost / conversions', 'money', 4, undefined, 'Cost per conversion'),
  D('cps', 'CPS', 'cost / conv_sale', 'money', 4),
  D('cpl', 'CPL', 'cost / conv_lead', 'money', 4),
  D('cpr', 'CPR', 'cost / conv_registration', 'money', 4),
  D('cpd', 'CPD', 'cost / conv_deposit', 'money', 4),
  D('ecpm_all', 'eCPM (all)', 'profit_all / clicks * 1000', 'money', 4),
  D('ecpm_confirmed', 'eCPM (confirmed)', 'profit_confirmed / clicks * 1000', 'money', 4),
  D('ec_all', 'EC (all)', 'revenue_all / conversions', 'money', 4),
  D('ec_confirmed', 'EC (confirmed)', 'revenue_confirmed / conversions', 'money', 4),
  D('lp_ctr', 'LP CTR', 'lp_clicks / lp_views * 100', 'percent', 2, 'positive'),
];

export class MetricRegistry {
  readonly list: MetricDef[];
  private byKey: Map<string, MetricDef>;
  private parsed = new Map<string, Expr>();

  constructor(types: ConversionTypeInfo[] = BUILTIN_CONVERSION_TYPES, custom: MetricDef[] = []) {
    this.list = [...baseMetrics(types), ...DERIVED_METRICS, ...custom];
    this.byKey = new Map(this.list.map((m) => [m.key, m]));
    for (const m of this.list) if (m.formula) this.parsed.set(m.key, parseFormula(m.formula));
  }

  get(key: string): MetricDef | undefined {
    return this.byKey.get(key);
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  expr(key: string): Expr | undefined {
    return this.parsed.get(key);
  }

  /** Base metrics needed to compute `keys` (dependency closure). Throws on unknown keys or cycles. */
  baseDeps(keys: Iterable<string>): Set<string> {
    const out = new Set<string>();
    const visit = (k: string, stack: string[]) => {
      const m = this.byKey.get(k);
      if (!m) throw new Error(`Unknown metric "${k}"`);
      if (stack.includes(k)) throw new Error(`Metric formula cycle: ${[...stack, k].join(' → ')}`);
      if (m.sql) out.add(k);
      else for (const r of formulaRefs(this.parsed.get(k)!)) visit(r, [...stack, k]);
    };
    for (const k of keys) visit(k, []);
    return out;
  }

  /** Every metric that depends (directly or not) on any of `keys`, plus the keys. */
  dependents(keys: Iterable<string>): Set<string> {
    const out = new Set(keys);
    let changed = true;
    while (changed) {
      changed = false;
      for (const m of this.list) {
        if (out.has(m.key) || !m.formula) continue;
        if ([...formulaRefs(this.parsed.get(m.key)!)].some((r) => out.has(r))) {
          out.add(m.key);
          changed = true;
        }
      }
    }
    return out;
  }
}
