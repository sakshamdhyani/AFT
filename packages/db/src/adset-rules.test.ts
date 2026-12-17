import { describe, expect, it } from 'vitest';
import { adsetColumn, evaluateRule, formatAlert, money, windowDays } from './adset-rules.js';
import { manualRates, toBase } from './currency.js';
import { readUsage } from './integrations/facebook-adsets.js';

describe('evaluateRule (spend ≥ COST_LIMIT and CPL ≥ CPL_LIMIT)', () => {
  const cpl = 2.5;
  const cost = 3;
  it.each([
    // spend, leads, pause
    [3, 0, true], // no leads: CPL infinite, spend at the limit
    [2.99, 0, false], // spend under COST_LIMIT
    [6, 2, true], // CPL 3.00 ≥ 2.50, spend ≥ 3
    [2.6, 1, false], // CPL reached, spend not
    [8, 4, false], // spend reached, CPL 2.00 not
    [5, 2, true], // CPL exactly 2.50
    [0, 0, false], // nothing spent
  ])('spend %s, leads %s → pause %s', (spend, leads, pause) => {
    expect(evaluateRule(spend, leads, cpl, cost).pause).toBe(pause);
  });

  it('reports CPL, or null with no leads', () => {
    expect(evaluateRule(6, 2, cpl, cost).cpl).toBe(3);
    expect(evaluateRule(6, 0, cpl, cost).cpl).toBeNull();
  });

  it('decides on the one limit that is set', () => {
    expect(evaluateRule(4, 0, null, 3).pause).toBe(true);
    expect(evaluateRule(4, 5, null, 3).pause).toBe(true);
    expect(evaluateRule(2, 0, null, 3).pause).toBe(false);
    expect(evaluateRule(0.5, 0, 2.5, null).pause).toBe(true);
    expect(evaluateRule(4, 2, 2.5, null).pause).toBe(false);
    expect(evaluateRule(0, 0, 2.5, null).pause).toBe(false);
  });

  it('never pauses without limits', () => {
    expect(evaluateRule(100, 0, null, null).pause).toBe(false);
  });
});

describe('windowDays', () => {
  it('spans whole account days', () => {
    expect(windowDays('today', '2026-03-01')).toEqual({ from: '2026-03-01', to: '2026-03-01' });
    expect(windowDays('yesterday', '2026-03-01')).toEqual({ from: '2026-02-28', to: '2026-02-28' });
    expect(windowDays('last_3d', '2026-03-01')).toEqual({ from: '2026-02-27', to: '2026-03-01' });
    expect(windowDays('last_7d', '2026-01-03')).toEqual({ from: '2025-12-28', to: '2026-01-03' });
  });
});

describe('adsetColumn', () => {
  it('maps whitelisted fields only', () => {
    expect(adsetColumn('sub_id_1')).toBe("coalesce(k.sub_ids[1], '')");
    expect(adsetColumn('sub_id_30', 'c')).toBe("coalesce(c.sub_ids[30], '')");
    expect(adsetColumn('external_id')).toBe("coalesce(k.external_id, '')");
    expect(() => adsetColumn('sub_id_31')).toThrow();
    expect(() => adsetColumn('sub_ids[1]; drop table x')).toThrow();
  });
});

describe('formatAlert', () => {
  const base = {
    campaign_name: 'Campaign A',
    adset_id: '123',
    adset_name: 'US Broad',
    cpl_limit: 2.5,
    cost_limit: 3,
    currency: 'USD',
    base_currency: 'USD',
    time_window: 'today' as const,
  };
  it('names both limits and the numbers', () => {
    const t = formatAlert({ ...base, status: 'paused', spend: 6.2, spend_base: 6.2, leads: 2, cpl: 3.1 });
    expect(t).toContain('paused ad set "US Broad" (123) in campaign Campaign A');
    expect(t).toContain(
      'Spend 6.20 USD reached the 3.00 USD limit and CPL 3.10 USD reached the 2.50 USD limit',
    );
    expect(t).toContain('2 leads, today');
  });
  it('explains a zero-lead pause and a failure', () => {
    expect(
      formatAlert({ ...base, status: 'paused', spend: 3, spend_base: 3, leads: 0, cpl: null }),
    ).toContain('no leads, so CPL reached');
    expect(
      formatAlert({
        ...base,
        status: 'failed',
        spend: 3,
        spend_base: 3,
        leads: 0,
        cpl: null,
        error: 'needs ads_management',
      }),
    ).toContain('could not pause ad set "US Broad" (123) in campaign Campaign A: needs ads_management');
  });
});

describe('readUsage', () => {
  it('takes the highest percent across Facebook usage headers', () => {
    const h = new Headers({
      'x-business-use-case-usage': JSON.stringify({
        '111': [
          {
            type: 'ads_insights',
            call_count: 12,
            total_cputime: 80,
            total_time: 5,
            estimated_time_to_regain_access: 7,
          },
        ],
      }),
      'x-app-usage': JSON.stringify({ call_count: 3, total_cputime: 1, total_time: 2 }),
    });
    expect(readUsage(h)).toEqual({ pct: 80, waitMin: 7 });
    expect(readUsage(new Headers())).toEqual({ pct: 0, waitMin: 0 });
  });
});

describe('ad accounts in other currencies', () => {
  it('shows base-currency numbers with the account amount beside spend', () => {
    const t = formatAlert({
      status: 'paused',
      campaign_name: 'VN',
      adset_id: '9',
      adset_name: 'HCM',
      spend: 98_000,
      spend_base: 3.85,
      leads: 0,
      cpl: null,
      cpl_limit: 2.5,
      cost_limit: 3,
      currency: 'VND',
      base_currency: 'USD',
      time_window: 'today',
    });
    expect(t).toContain('Spend 3.85 USD (98,000 VND) reached the 3.00 USD limit');
    expect(t).toContain('no leads, so CPL reached the 2.50 USD limit');
  });

  it('formats large amounts without decimals', () => {
    expect(money(98000, 'VND')).toBe('98,000 VND');
    expect(money(250.5, 'INR')).toBe('250.50 INR');
  });

  it('reads manual rates and converts with them', () => {
    expect(manualRates({ vnd: 0.0000393, AED: 0.27, US: 1, XYZ: -1, EUR: 'x' })).toEqual({
      VND: 0.0000393,
      AED: 0.27,
    });
    expect(manualRates(null)).toEqual({});
    const rates = { base: 'USD', rates: new Map([['INR', 0.012]]) };
    expect(toBase(rates, 250, 'INR')).toBeCloseTo(3);
    expect(toBase(rates, 98000, 'VND')).toBeNull();
    expect(toBase(rates, 3, 'USD')).toBe(3);
  });
});
