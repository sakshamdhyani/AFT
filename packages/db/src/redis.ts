import { Redis } from 'ioredis';

/** Redis client that never blocks startup: connects lazily and fails fast when Redis is down. */
export function createRedis(url: string): Redis {
  return new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
}

export async function pingRedis(redis: Redis): Promise<boolean> {
  try {
    if (redis.status === 'wait') await redis.connect();
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
}
