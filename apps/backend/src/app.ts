import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { AppConfig } from './config/env.js';
import { createLogger } from './core/logger.js';
import { Metrics } from './core/metrics.js';
import { openDatabase } from './database/database.js';
import { registerRoutes } from './routes/register.js';
import { createRealtimeServer } from './realtime/socket.js';

export async function buildApp(config: AppConfig): Promise<FastifyInstance> {
  const logger = createLogger(config);
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'headers.authorization',
          '*.token',
          '*.API_TOKEN',
          'apiToken',
        ],
        censor: '[REDACTED]',
      },
    },
    bodyLimit: 64 * 1024,
    genReqId: () => crypto.randomUUID(),
  });
  const database = await openDatabase(config.DATABASE_PATH, logger);
  const metrics = new Metrics();
  const startedAt = Date.now();
  await app.register(helmet);
  await app.register(cors, { origin: config.CORS_ORIGINS, credentials: false });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  if (config.DOCS_ENABLED) {
    await app.register(swagger, {
      openapi: {
        info: { title: 'LivePlay Studio API', version: '0.1.0' },
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      },
    });
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }
  app.decorate('io', null as unknown as import('socket.io').Server);
  registerRoutes(app, config, metrics, database.client, startedAt);
  app.addHook('onResponse', async (request, reply) => {
    metrics.record(reply.statusCode);
  });
  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error, requestId: request.id }, 'Request failed');
    const candidateStatus =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? error.statusCode
        : undefined;
    const status =
      typeof candidateStatus === 'number' && candidateStatus >= 400 && candidateStatus < 500
        ? candidateStatus
        : 500;
    const message = error instanceof Error ? error.message : 'Request failed';
    void reply
      .code(status)
      .send({
        error: {
          code: status === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
          message: status === 500 ? 'Internal server error' : message,
        },
        requestId: request.id,
      });
  });
  app.setNotFoundHandler((request, reply) => {
    void reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', message: 'Route not found' }, requestId: request.id });
  });
  app.addHook('onClose', async () => {
    database.close();
    logger.info('Database closed');
  });
  const io = createRealtimeServer(app.server, config, logger);
  app.io = io;
  app.addHook('onClose', async () => {
    await io.close();
  });
  app.log.info({ host: config.HOST, port: config.PORT }, 'Application initialized');
  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    io: import('socket.io').Server;
  }
}
