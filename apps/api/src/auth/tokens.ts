import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const ALPHANUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export function randomAlphanumeric(n: number): string {
  const buf = randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHANUM[buf[i]! % ALPHANUM.length];
  return out;
}

/** API key format `aft_<8-char prefix>_<32-char secret>` (docs/build/08 §4). */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const prefix = randomAlphanumeric(8);
  const key = `aft_${prefix}_${randomAlphanumeric(32)}`;
  return { key, prefix, hash: sha256(key) };
}

export function looksLikeApiKey(s: string): boolean {
  return /^aft_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}$/.test(s);
}
