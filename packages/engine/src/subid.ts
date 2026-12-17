import { randomBytes } from 'node:crypto';

/** Crockford base32 (no I, L, O, U). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 2024-01-01T00:00:00Z: subids count seconds from here. */
export const SUBID_EPOCH = Date.UTC(2024, 0, 1) / 1000;

/**
 * The last 8 characters (40 bits) are not random: 6 bits of router number (0-63, AFT_ROUTER_ID)
 * then a 34-bit counter that goes up by one for every click. Two subids from one router
 * differ in their counter unless 17 billion clicks fall in a single second, and two routers
 * differ in their router number, so a subid is never handed out twice.
 *
 * The counter starts at a random value so the subids do not reveal click totals. A router
 * that restarts starts a new random counter, so it must not issue subids in a second the old
 * process may have used: `subidsReady()` waits for the next second before the router listens.
 */
const NODE_BITS = 6n;
const COUNTER_BITS = 34n;
const COUNTER_MASK = (1n << COUNTER_BITS) - 1n;
export const MAX_ROUTER_ID = Number((1n << NODE_BITS) - 1n);

let node = 0n;
let counter = BigInt('0x' + randomBytes(5).toString('hex')) & COUNTER_MASK;
let bootSecond = Math.floor(Date.now() / 1000);

/** Sets this router's number (AFT_ROUTER_ID); each router running at once needs its own. */
export function setRouterId(id: number): void {
  if (!Number.isInteger(id) || id < 0 || id > MAX_ROUTER_ID)
    throw new Error(`Router id must be a whole number from 0 to ${MAX_ROUTER_ID}, got ${id}`);
  node = BigInt(id);
}

/** Resolves once the clock has left the second this process started in (see above). */
export async function subidsReady(): Promise<void> {
  const wait = (bootSecond + 1) * 1000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait + 5));
}

/** Test hook: restart the counter at `value` and forget the boot second. */
export function resetSubidCounter(value = 0): void {
  counter = BigInt(value) & COUNTER_MASK;
  bootSecond = 0;
}

/**
 * 16-char sortable click id (docs/build/04 §9.1): 8 chars of seconds since 2024-01-01, then
 * 8 chars of router number + counter. The postback handler reads the click date back from it.
 */
export function newSubid(now = Date.now()): string {
  let secs = Math.max(0, Math.floor(now / 1000) - SUBID_EPOCH);
  let head = '';
  for (let i = 0; i < 8; i++) {
    head = ALPHABET[secs % 32] + head;
    secs = Math.floor(secs / 32);
  }
  counter = (counter + 1n) & COUNTER_MASK;
  let bits = (node << COUNTER_BITS) | counter;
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
