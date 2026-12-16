import type { Binding, ClickStore } from './types.js';

/**
 * In-process ClickStore for tests, Simulate traffic and single-process setups without Redis.
 * Expiry is checked on read.
 */
export class MemoryStore implements ClickStore {
  private kv = new Map<string, { v: unknown; exp: number }>();
  constructor(private readonly clock: () => number = Date.now) {}

  private live(key: string) {
    const e = this.kv.get(key);
    if (!e) return undefined;
    if (e.exp && e.exp <= this.clock()) {
      this.kv.delete(key);
      return undefined;
    }
    return e;
  }

  private put(key: string, v: unknown, ttlSec: number | null) {
    this.kv.set(key, { v, exp: ttlSec ? this.clock() + ttlSec * 1000 : 0 });
    if (this.kv.size > 500_000) this.kv.delete(this.kv.keys().next().value as string);
  }

  async firstSeen(keys: string[], ttlSec: number): Promise<boolean[]> {
    return keys.map((k) => {
      if (this.live(k)) return false;
      this.put(k, 1, ttlSec);
      return true;
    });
  }

  async getBinding(campaignId: string, visitorKey: string): Promise<Binding | null> {
    return (this.live(`b:${campaignId}:${visitorKey}`)?.v as Binding) ?? null;
  }

  async setBinding(campaignId: string, visitorKey: string, b: Binding, ttlSec: number): Promise<void> {
    this.put(`b:${campaignId}:${visitorKey}`, b, ttlSec);
  }

  async incr(key: string, ttlSec: number | null): Promise<number> {
    const e = this.live(key);
    const n = (typeof e?.v === 'number' ? e.v : 0) + 1;
    if (e) e.v = n;
    else this.put(key, n, ttlSec);
    return n;
  }

  async get(key: string): Promise<number> {
    const v = this.live(key)?.v;
    return typeof v === 'number' ? v : 0;
  }

  async setCount(key: string, value: number, ttlSec: number): Promise<void> {
    this.put(key, value, ttlSec);
  }

  async putJson(key: string, value: unknown, ttlSec: number): Promise<void> {
    this.put(key, value, ttlSec);
  }

  async getJson<T>(key: string): Promise<T | null> {
    return (this.live(key)?.v as T) ?? null;
  }
}
