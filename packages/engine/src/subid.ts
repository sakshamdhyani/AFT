import { randomBytes } from 'node:crypto';

/** Crockford base32 (no I, L, O, U). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 2024-01-01T00:00:00Z: subids count seconds from here. */
export const SUBID_EPOCH = Date.UTC(2024, 0, 1) / 1000;

/**
 * 16-char sortable click id (docs/build/04 §9.1): 8 chars of seconds since 2024-01-01,
 * then 8 random chars. The postback handler can read the click date back from it.
 */
export function newSubid(now = Date.now(), rand: Buffer = randomBytes(5)): string {
  let secs = Math.max(0, Math.floor(now / 1000) - SUBID_EPOCH);
  let head = '';
  for (let i = 0; i < 8; i++) {
    head = ALPHABET[secs % 32] + head;
    secs = Math.floor(secs / 32);
  }
  // 5 random bytes = 40 bits = 8 base32 chars.
  let bits = 0n;
  for (const b of rand) bits = (bits << 8n) | BigInt(b);
  let tail = '';
  for (let i = 0; i < 8; i++) {
    tail = ALPHABET[Number(bits & 31n)] + tail;
    bits >>= 5n;
  }
  return head + tail;
}

/** Click time encoded in a subid, or null when it is not one of ours. */
export function subidTime(subid: string): Date | null {
  if (!/^[0-9A-HJKMNP-TV-Z]{16}$/.test(subid)) return null;
  let secs = 0;
  for (const ch of subid.slice(0, 8)) secs = secs * 32 + ALPHABET.indexOf(ch);
  return new Date((secs + SUBID_EPOCH) * 1000);
}

/** 16-char random visitor code for the `_aftv` cookie (80 random bits). */
export function newVisitorCode(rand: Buffer = randomBytes(10)): string {
  let bits = 0n;
  for (const b of rand) bits = (bits << 8n) | BigInt(b);
  let s = '';
  for (let i = 0; i < 16; i++) {
    s = ALPHABET[Number(bits & 31n)] + s;
    bits >>= 5n;
  }
  return s;
}
