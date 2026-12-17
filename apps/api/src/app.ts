import { existsSync } from 'node:fs';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  hasZodFastifySchemaValidationErrors,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { isAppError, type Logger } from '@aft/config';
import { APP_NAME } from '@aft/shared';
import type { AppDeps } from './deps.js';
import { authPlugin } from './auth/plugin.js';
import { healthRoutes, type HealthChecks } from './routes/health.js';
import { setupRoutes } from './routes/setup.js';
import { authRoutes } from './routes/auth.js';
import { usersRoutes } from './routes/users.js';
import { groupsRoutes } from './routes/groups.js';
import { archiveRoutes } from './routes/archive.js';
import { catalogueRoutes } from './routes/catalogue.js';
import { pagesRoutes } from './routes/pages.js';
import { conversionRoutes } from './routes/conversions.js';
import { campaignRoutes } from './routes/campaigns.js';
import { reportRoutes } from './routes/reports.js';
import { bwListRoutes } from './routes/bw-lists.js';
import { adminHostGuard, domainRoutes } from './routes/domains.js';
import { geoRoutes } from './routes/geo.js';
import { searchRoutes } from './routes/search.js';
import { integrationRoutes } from './routes/integrations.js';
import { twoFactorRoutes } from './routes/two-factor.js';
import { settingsRoutes } from './routes/settings.js';
import { adsetRuleRoutes } from './routes/adset-rules.js';
import {
  deleteStatsRoutes,
  logRoutes,
  maintenanceRoutes,
  metricsRoute,
  simulateRoutes,
  updateRoutes,
} from './routes/maintenance.js';
import { entityRoutes } from './entities/crud.js';
import { ENTITIES } from './entities/defs.js';

export const API_PREFIX = '/admin/api/v1';

export interface AppOptions {
  logger?: Logger | boolean;
  checks: HealthChecks;
  /** Data stores; without them only health probes and OpenAPI are served. */
  deps?: AppDeps;
  version?: string;
  /** Built SPA (apps/web/dist) served under /admin when present. */
  webDist?: string;
}

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

const CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

/** Images may be data: URLs (branding logo and favicon); styles inline (React style props). */
export const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const loggerInstance = typeof opts.logger === 'object' ? (opts.logger as FastifyBaseLogger) : undefined;
  const base = Fastify({
    loggerInstance,
    logger: loggerInstance ? undefined : (opts.logger ?? false),
    trustProxy: true,
  });
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);

  // Security headers for the admin panel and api (docs/build/08 §6). A route that sets its own CSP keeps it.
  app.addHook('onSend', async (req, reply) => {
    if (!reply.hasHeader('content-security-policy')) reply.header('content-security-policy', ADMIN_CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'same-origin');
    reply.header('cross-origin-opener-policy', 'same-origin');
    if (req.protocol === 'https') reply.header('strict-transport-security', 'max-age=31536000');
  });
  app.setSerializerCompiler(serializerCompiler);

  await app.register(swagger, {
    openapi: {
      info: { title: `${APP_NAME} admin API`, version: opts.version ?? '0.1.0' },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          apiKey: { type: 'apiKey', in: 'header', name: 'Api-Key' },
          session: { type: 'apiKey', in: 'cookie', name: 'aft_sid' },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  // Consistent error shape: { error: { code, message, details? } } (docs/build/03-api.md)
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      const body: ErrorBody = {
        error: { code: 'validation_error', message: 'Request validation failed', details: err.validation },
      };
      return reply.status(422).send(body);
    }
    if (isAppError(err)) {
      const body: ErrorBody = { error: { code: err.code, message: err.message, details: err.details } };
      return reply.status(err.statusCode).send(body);
    }
    const status = typeof err.statusCode === 'number' && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'unhandled error');
    const body: ErrorBody = {
      error: {
        code: status >= 500 ? 'internal_error' : (CODES[status] ?? 'bad_request'),
        message: status >= 500 ? 'Internal server error' : err.message,
      },
    };
    return reply.status(status).send(body);
  });

  app.setNotFoundHandler((_req, reply) => {
    const body: ErrorBody = { error: { code: 'not_found', message: 'Route not found' } };
    return reply.status(404).send(body);
  });

  await app.register(healthRoutes, { checks: opts.checks, version: opts.version ?? '0.1.0' });
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  if (opts.deps) {
    const deps = opts.deps;
    await app.register(cookie);
    await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute' });
    // A domain whose "Admin dashboard" is Deny answers 404 for the admin (docs/build/07 §3).
    await app.register(metricsRoute, { deps, version: opts.version ?? '0.1.0' });
    const adminAllowed = adminHostGuard(deps);
    app.addHook('onRequest', async (req, reply) => {
      if (req.url !== '/admin' && !req.url.startsWith('/admin/')) return;
      if (!(await adminAllowed(req.headers.host ?? ''))) {
        return reply.status(404).type('text/plain').send('Not Found');
      }
    });
    await app.register(
      async (api) => {
        await api.register(authPlugin, { deps });
        await api.register(healthRoutes, { checks: opts.checks, version: opts.version ?? '0.1.0' });
        await api.register(setupRoutes, { deps });
        await api.register(authRoutes, { deps });
        await api.register(twoFactorRoutes, { deps });
        await api.register(usersRoutes, { deps });
        await api.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 5 } });
        await api.register(catalogueRoutes, { deps });
        await api.register(groupsRoutes, { deps });
        await api.register(archiveRoutes, { deps });
        await api.register(pagesRoutes, { deps });
        await api.register(campaignRoutes, { deps });
        await api.register(conversionRoutes, { deps });
        await api.register(reportRoutes, { deps });
        await api.register(bwListRoutes, { deps });
        await api.register(domainRoutes, { deps });
        await api.register(geoRoutes, { deps });
        await api.register(settingsRoutes, { deps });
        await api.register(maintenanceRoutes, { deps, version: opts.version ?? '0.1.0' });
        await api.register(logRoutes, { deps });
        await api.register(simulateRoutes, { deps });
        await api.register(deleteStatsRoutes, { deps });
        await api.register(updateRoutes, { deps, version: opts.version ?? '0.1.0' });
        await api.register(searchRoutes, { deps });
        await api.register(integrationRoutes, { deps });
        await api.register(adsetRuleRoutes, { deps });
        for (const def of ENTITIES) await api.register(entityRoutes(def), { deps });
      },
      { prefix: API_PREFIX },
    );
  }

  if (opts.webDist && existsSync(opts.webDist)) {
    await app.register(fastifyStatic, { root: opts.webDist, prefix: '/admin/', wildcard: false });
    // SPA fallback: any /admin/* page that is not an API call or a file gets index.html.
    app.get('/admin', (_req, reply) => reply.redirect('/admin/'));
    app.get('/admin/*', (req, reply) => {
      if (req.url.startsWith('/admin/api/')) {
        return reply.status(404).send({ error: { code: 'not_found', message: 'Route not found' } });
      }
      return reply.sendFile('index.html');
    });
  }

  return base;
}
