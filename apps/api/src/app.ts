import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify';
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
import { healthRoutes, type HealthChecks } from './routes/health.js';

export interface AppOptions {
  logger?: Logger | boolean;
  checks: HealthChecks;
  version?: string;
}

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const loggerInstance = typeof opts.logger === 'object' ? (opts.logger as FastifyBaseLogger) : undefined;
  const base = Fastify({
    loggerInstance,
    logger: loggerInstance ? undefined : (opts.logger ?? false),
    trustProxy: true,
  });
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(swagger, {
    openapi: {
      info: { title: `${APP_NAME} admin API`, version: opts.version ?? '0.1.0' },
      components: {
        securitySchemes: {
          apiKey: { type: 'apiKey', in: 'header', name: 'Api-Key' },
          session: { type: 'apiKey', in: 'cookie', name: 'aft_session' },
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
        code: status >= 500 ? 'internal_error' : 'bad_request',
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

  return base;
}
