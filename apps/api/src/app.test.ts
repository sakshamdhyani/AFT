import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { NotFoundError } from '@aft/config';
import { buildApp } from './app.js';

describe('api app', () => {
  let app: FastifyInstance;
  let dbUp = true;

  beforeAll(async () => {
    app = await buildApp({ logger: false, checks: { db: async () => dbUp, redis: async () => true } });
    const r = app.withTypeProvider<ZodTypeProvider>();
    r.post(
      '/test/echo',
      { schema: { body: z.object({ name: z.string().min(1) }) } },
      async (req) => req.body,
    );
    r.get('/test/missing', async () => {
      throw new NotFoundError('Campaign');
    });
    r.get('/test/boom', async () => {
      throw new Error('secret detail');
    });
    await app.ready();
  });
  afterAll(() => app.close());

  it('GET /healthz', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('GET /readyz reflects dependency checks', async () => {
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
    dbUp = false;
    const res = await app.inject({ url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'degraded', checks: { db: false, redis: true } });
    dbUp = true;
  });

  it('serves the OpenAPI document', async () => {
    const res = await app.inject({ url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.paths['/healthz']).toBeDefined();
  });

  it('returns 422 with details on validation errors', async () => {
    const res = await app.inject({ method: 'POST', url: '/test/echo', payload: { name: '' } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('validation_error');
  });

  it('maps AppError to its status and code', async () => {
    const res = await app.inject({ url: '/test/missing' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'not_found', message: 'Campaign not found' } });
  });

  it('hides internal error messages', async () => {
    const res = await app.inject({ url: '/test/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.message).toBe('Internal server error');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await app.inject({ url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });
});
