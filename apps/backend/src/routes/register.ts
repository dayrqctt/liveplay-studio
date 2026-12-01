import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config/env.js';
import type { Metrics } from '../core/metrics.js';
import type { DatabaseSync } from 'node:sqlite';
import { isDatabaseReady } from '../database/database.js';
import { authenticate } from '../middleware/auth.js';
import { PROTOCOL_VERSION } from '@liveplay/shared-protocol';

export function registerRoutes(
  app: FastifyInstance,
  config: AppConfig,
  metrics: Metrics,
  client: DatabaseSync,
  startedAt: number,
): void {
  app.get(
    '/health',
    {
      schema: {
        tags: ['health'],
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['ok'] },
              protocolVersion: { type: 'string' },
            },
            required: ['status', 'protocolVersion'],
          },
        },
      },
    },
    async () => ({ status: 'ok', protocolVersion: PROTOCOL_VERSION }),
  );
  app.get(
    '/ready',
    {
      schema: {
        tags: ['health'],
        response: {
          200: {
            type: 'object',
            properties: { status: { type: 'string', enum: ['ready'] } },
            required: ['status'],
          },
          503: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] },
        },
      },
    },
    async (_request, reply) => {
      if (!isDatabaseReady(client)) return reply.code(503).send({ status: 'not_ready' });
      return { status: 'ready' };
    },
  );
  const auth = authenticate(config);
  app.get(
    '/api/v1/status',
    {
      preHandler: auth,
      schema: {
        tags: ['admin'],
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              protocolVersion: { type: 'string' },
              uptimeSeconds: { type: 'integer' },
            },
            required: ['status', 'protocolVersion', 'uptimeSeconds'],
          },
          401: {
            type: 'object',
            properties: {
              error: {
                type: 'object',
                properties: { code: { type: 'string' }, message: { type: 'string' } },
              },
              requestId: { type: 'string' },
            },
            required: ['error', 'requestId'],
          },
        },
      },
    },
    async () => ({
      status: 'ok',
      protocolVersion: PROTOCOL_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    }),
  );
  app.get(
    '/api/v1/metrics',
    {
      preHandler: auth,
      schema: {
        tags: ['admin'],
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              uptimeSeconds: { type: 'integer' },
              events: { type: 'object', additionalProperties: true },
              memory: { type: 'object', additionalProperties: { type: 'number' } },
              activeConnections: { type: 'integer' },
              requests: {
                type: 'object',
                properties: { total: { type: 'integer' }, errors: { type: 'integer' } },
                required: ['total', 'errors'],
              },
            },
            required: ['uptimeSeconds', 'memory', 'activeConnections', 'requests'],
          },
          401: {
            type: 'object',
            properties: {
              error: {
                type: 'object',
                properties: { code: { type: 'string' }, message: { type: 'string' } },
              },
              requestId: { type: 'string' },
            },
            required: ['error', 'requestId'],
          },
        },
      },
    },
    async () => ({
      ...metrics.snapshot(app.io.engine.clientsCount, startedAt),
      events: app.events.stats(),
      commands: app.commands.metrics(app.gameGateway.connectedCount),
    }),
  );
}
