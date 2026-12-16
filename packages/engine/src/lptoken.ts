import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LpTokenData } from './types.js';

/** Signed LP token: base64url(json).base64url(hmac-sha256 first 16 bytes). */
export function signLpToken(data: LpTokenData, secret: string): string {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest().subarray(0, 16).toString('base64url');
  return `${body}.${sig}`;
}

export function verifyLpToken(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): LpTokenData | null {
  const [body, sig] = token.split('.');
  if (!body || !sig || token.length > 2048) return null;
  const want = createHmac('sha256', secret).update(body).digest().subarray(0, 16);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString()) as LpTokenData;
    if (typeof data.exp !== 'number' || data.exp < nowSec) return null;
    return data;
  } catch {
    return null;
  }
}
