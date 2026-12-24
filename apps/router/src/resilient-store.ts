import { MemoryStore, type Binding, type ClickStore } from '@aft/engine';

/**
 * Keeps clicks flowing when Redis fails at runtime (the Redis client has no offline queue, so
 * every call rejects at once while it is down). A failed call is answered from process memory
 * instead: uniqueness, bindings and limits are then per process and may be off for a while, but
 * the visitor still gets routed and the click is recorded.
 */
export class ResilientStore implements ClickStore {
  private lastWarn = 0;

  constructor(
    private readonly primary: ClickStore,
    private readonly fallback: ClickStore = new MemoryStore(),
    private readonly warn: (err: unknown) => void = () => undefined,
  ) {}

  private async run<T>(op: (s: ClickStore) => Promise<T>): Promise<T> {
    try {
      return await op(this.primary);
    } catch (err) {
      const now = Date.now();
      if (now - this.lastWarn > 30_000) {
        this.lastWarn = now;
        this.warn(err);
      }
      return op(this.fallback);
    }
  }

  firstSeen(keys: string[], ttlSec: number): Promise<boolean[]> {
    return this.run((s) => s.firstSeen(keys, ttlSec));
  }
  getBinding(campaignId: string, visitorKey: string): Promise<Binding | null> {
    return this.run((s) => s.getBinding(campaignId, visitorKey));
  }
  setBinding(campaignId: string, visitorKey: string, b: Binding, ttlSec: number): Promise<void> {
    return this.run((s) => s.setBinding(campaignId, visitorKey, b, ttlSec));
  }
  incr(key: string, ttlSec: number | null): Promise<number> {
    return this.run((s) => s.incr(key, ttlSec));
  }
  get(key: string): Promise<number> {
    return this.run((s) => s.get(key));
  }
  setCount(key: string, value: number, ttlSec: number): Promise<void> {
    return this.run((s) => s.setCount(key, value, ttlSec));
  }
  putJson(key: string, value: unknown, ttlSec: number): Promise<void> {
    return this.run((s) => s.putJson(key, value, ttlSec));
  }
  getJson<T>(key: string): Promise<T | null> {
    return this.run((s) => s.getJson<T>(key));
  }
}
