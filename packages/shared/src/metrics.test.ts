import { describe, expect, it } from 'vitest';
import { MetricRegistry } from './metrics.js';
import { evalFormula, formulaToSql, parseFormula } from './formula.js';

describe('formula', () => {
  it('respects precedence and parentheses', () => {
    const v = (f: string) => evalFormula(parseFormula(f), () => 0);
    expect(v('1 + 2 * 3')).toBe(7);
    expect(v('(1 + 2) * 3')).toBe(9);
    expect(v('10 / 4 - 1')).toBe(1.5);
    expect(v('-2 * 3')).toBe(-6);
  });
  it('returns null on division by zero and compiles to nullif SQL', () => {
    expect(evalFormula(parseFormula('a / b'), (k) => (k === 'a' ? 5 : 0))).toBeNull();
    expect(formulaToSql(parseFormula('a / b'), (k) => k)).toBe('((a)::numeric / nullif((b)::numeric, 0))');
  });
  it('rejects garbage', () => {
    expect(() => parseFormula('clicks +')).toThrow();
    expect(() => parseFormula('clicks; drop table')).toThrow();
    expect(() => parseFormula('(clicks')).toThrow();
  });
});

describe('MetricRegistry', () => {
  const reg = new MetricRegistry();
  it('resolves base dependencies of derived metrics', () => {
    expect([...reg.baseDeps(['roi_confirmed'])].sort()).toEqual(['cost', 'revenue_confirmed']);
    expect([...reg.baseDeps(['approve_pct'])].sort()).toEqual(['conv_lead', 'conv_rejected', 'conv_sale']);
  });
  it('computes ROI and CR the documented way', () => {
    const vals: Record<string, number> = { revenue_confirmed: 150, cost: 100, conversions: 3, clicks: 200 };
    const get = (k: string): number | null => {
      if (k in vals) return vals[k]!;
      const e = reg.expr(k);
      return e ? evalFormula(e, get) : null;
    };
    expect(evalFormula(reg.expr('roi_confirmed')!, get)).toBe(50);
    expect(evalFormula(reg.expr('cr')!, get)).toBe(1.5);
  });
  it('lists dependents for hidden-metric expansion', () => {
    const d = reg.dependents(['revenue_confirmed']);
    expect(d.has('roi_confirmed')).toBe(true);
    expect(d.has('ecpm_confirmed')).toBe(true);
    expect(d.has('cpc')).toBe(false);
  });
  it('throws on unknown metrics', () => {
    expect(() => reg.baseDeps(['nope'])).toThrow(/Unknown metric/);
  });
  it('counts only in_conversions types in Conv.', () => {
    expect(reg.get('conversions')!.sql).not.toContain("'rejected'");
    expect(reg.get('conversions')!.sql).toContain("'sale'");
  });
});
