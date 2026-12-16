import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  hashRecoveryCode,
  newRecoveryCodes,
  totpAt,
  verifyTotp,
} from './totp.js';

describe('totp', () => {
  // RFC 6238 appendix B, SHA-1 secret "12345678901234567890" (8 digits there; the last 6 here).
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('matches the RFC 6238 test vectors', () => {
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(secret, Math.floor(2000000000 / 30))).toBe('279037');
  });
  it('round-trips base32', () => {
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  });
  it('accepts one step of drift and never the same step twice', () => {
    const at = 1111111109_000;
    const step = Math.floor(1111111109 / 30);
    expect(verifyTotp(secret, totpAt(secret, step), at)).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), at)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step - 2), at)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step), at, step)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', at)).toBeNull();
  });
  it('makes recovery codes that hash the same however they are typed', () => {
    const [c] = newRecoveryCodes(1);
    expect(c).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    expect(hashRecoveryCode(` ${c!.toUpperCase()} `)).toBe(hashRecoveryCode(c!));
  });
});
