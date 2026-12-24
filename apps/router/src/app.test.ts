import { describe, expect, it } from 'vitest';
import { buildRouter } from './app.js';

describe('router app', () => {
  it('answers health probes, robots.txt and 404s unknown paths', async () => {
    const app = await buildRouter({
      logger: false,
      checks: { db: async () => true, redis: async () => false },
    });
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(503);
    expect((await app.inject({ url: '/robots.txt' })).body).toContain('Disallow: /');
    const res = await app.inject({ url: '/some-alias' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('stays ready, but degraded, when only Redis is down and the engine is on', async () => {
    const app = await buildRouter({
      logger: false,
      checks: { db: async () => true, redis: async () => false },
      engine: {
        config: {} as never,
        sink: { write: () => undefined },
        dataDir: '.',
        secret: 's',
      },
    });
    const res = await app.inject({ url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('degraded');
    await app.close();
  });
});
