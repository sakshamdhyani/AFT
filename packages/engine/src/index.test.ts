import { describe, expect, it } from 'vitest';
import { FLOW_TIER_ORDER } from './index.js';

describe('engine', () => {
  it('evaluates forced flows first and default flows last', () => {
    expect(FLOW_TIER_ORDER[0]).toBe('forced');
    expect(FLOW_TIER_ORDER.at(-1)).toBe('default');
  });
});
