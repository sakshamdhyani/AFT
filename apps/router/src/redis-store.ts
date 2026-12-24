import type { Redis } from 'ioredis';
import type { Binding, ClickStore } from '@aft/engine';

const INCR_EXPIRE = `local n = redis.call('incr', KEYS[1])
if n == 1 and tonumber(ARGV[1]) > 0 then redis.call('expire', KEYS[1], ARGV[1]) end
return n`;

/** ClickStore on Redis (docs/build/04 §5.2, §10): shared by every router process. */
export class RedisStore implements ClickStore {
  constructor(private readonly redis: Redis) {}

  async firstSeen(keys: string[], ttlSec: number): Promise<boolean[]> {
    const p = this.redis.pipeline();
    for (const k of keys) p.set(k, '1', 'EX', ttlSec, 'NX');
    const res = (await p.exec()) ?? [];
    return res.map(([, v]) => v === 'OK');
  }

  async getBinding(campaignId: string, visitorKey: string): Promise<Binding | null> {
    const h = await this.redis.hgetall(`b:${campaignId}:${visitorKey}`);
    return Object.keys(h).length ? (h as Binding) : null;
  }

  async setBinding(campaignId: string, visitorKey: string, b: Binding, ttlSec: number): Promise<void> {
    const key = `b:${campaignId}:${visitorKey}`;
    const fields = Object.fromEntries(Object.entries(b).filter(([, v]) => v));
    await this.redis.multi().del(key).hset(key, fields).expire(key, ttlSec).exec();
  }

  async incr(key: string, ttlSec: number | null): Promise<number> {
    // One atomic script: a crash between INCR and EXPIRE must not leave a counter without expiry.
    return (await this.redis.eval(INCR_EXPIRE, 1, key, String(ttlSec ?? 0))) as number;
  }

  async get(key: string): Promise<number> {
    return Number((await this.redis.get(key)) ?? 0) || 0;
  }

  async setCount(key: string, value: number, ttlSec: number): Promise<void> {
    await this.redis.set(key, String(value), 'EX', ttlSec);
  }

  async putJson(key: string, value: unknown, ttlSec: number): Promise<void> {
    await this.redis.set(key, JSON.stringify(value), 'EX', ttlSec);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const v = await this.redis.get(key);
    return v ? (JSON.parse(v) as T) : null;
  }
}
