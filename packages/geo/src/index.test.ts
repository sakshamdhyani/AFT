import { describe, expect, it } from 'vitest';
import { ipVersion } from './index.js';

describe('ipVersion', () => {
  it('detects IPv4, IPv6 and garbage', () => {
    expect(ipVersion('203.0.113.5')).toBe(4);
    expect(ipVersion('2001:db8::1')).toBe(6);
    expect(ipVersion('not-an-ip')).toBe(0);
  });
});
