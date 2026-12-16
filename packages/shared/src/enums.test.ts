import { describe, expect, it } from 'vitest';
import { ENUMS, PERMISSION_SECTIONS } from './enums.js';

describe('ENUMS', () => {
  it('has unique values in every enum', () => {
    for (const [name, values] of Object.entries(ENUMS)) {
      expect(new Set(values).size, name).toBe(values.length);
    }
  });

  it('lists the flow tiers in evaluation order', () => {
    expect(ENUMS.flow_type).toEqual(['forced', 'regular', 'default']);
  });

  it('has the seven permission sections', () => {
    expect(PERMISSION_SECTIONS).toHaveLength(7);
  });
});
