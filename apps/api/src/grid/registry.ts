import { MetricRegistry, type ConversionTypeInfo, type MetricDef } from '@aft/shared';
import type { AppDeps } from '../deps.js';

let cached: { at: number; reg: MetricRegistry } | null = null;
const TTL_MS = 30_000;

/** Metric registry with this install's conversion types and custom metrics (cached 30 s). */
export async function loadRegistry(deps: AppDeps): Promise<MetricRegistry> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.reg;
  const [types, custom] = await Promise.all([
    deps.pool.query<ConversionTypeInfo>(
      `select key, name, in_conversions, in_revenue, revenue_bucket, is_builtin
         from conversion_types where state = 'active' order by position, id`,
    ),
    deps.pool.query<{ key: string; name: string; formula: string; format: string; decimals: number }>(
      'select key, name, formula, format, decimals from custom_metrics order by id',
    ),
  ]);
  const customDefs: MetricDef[] = custom.rows.map((c) => ({
    key: c.key,
    label: c.name,
    kind: 'custom',
    formula: c.formula,
    format: c.format as MetricDef['format'],
    decimals: c.decimals,
  }));
  let reg: MetricRegistry;
  try {
    reg = new MetricRegistry(types.rows.length ? types.rows : undefined, customDefs);
  } catch {
    // A broken custom formula must not take every grid down.
    reg = new MetricRegistry(types.rows.length ? types.rows : undefined);
  }
  cached = { at: Date.now(), reg };
  return reg;
}

export function invalidateRegistry(): void {
  cached = null;
}
