import { loadMetricRegistry } from '@aft/db';
import type { MetricRegistry } from '@aft/shared';
import type { AppDeps } from '../deps.js';

let cached: { at: number; reg: MetricRegistry } | null = null;
const TTL_MS = 30_000;

/** Metric registry with this install's conversion types and custom metrics (cached 30 s). */
export async function loadRegistry(deps: AppDeps): Promise<MetricRegistry> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.reg;
  const reg = await loadMetricRegistry(deps.pool);
  cached = { at: Date.now(), reg };
  return reg;
}

export function invalidateRegistry(): void {
  cached = null;
}
