import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { IngestError } from '../modules/events/normalize.js';
import {
  PreviewRequestSchema,
  SimulationRequestSchema,
} from '../modules/simulator/schema.js';
import { SimulationConflictError, SimulationInputError } from '../modules/simulator/runner.js';

const runParams = z.strictObject({ runId: z.uuid() });
const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  before: z.iso.datetime().optional(),
});
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
});
const error = object({
  error: object({ code: { type: 'string' }, message: { type: 'string' } }),
  requestId: { type: 'string' },
});
const errors = { 400: error, 401: error, 404: error, 409: error };
const common = { tags: ['simulator'], security: [{ bearerAuth: [] }] };
const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });
const problem = (
  reply: import('fastify').FastifyReply,
  request: import('fastify').FastifyRequest,
  status: number,
  message: string,
) =>
  reply
    .code(status)
    .send({
      error: { code: status === 404 ? 'NOT_FOUND' : status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message },
      requestId: request.id,
    });

export async function simulatorRoutes(app: FastifyInstance, config: AppConfig) {
  app.addHook('onRequest', authenticate(config));
  app.setValidatorCompiler(() => () => true);

  app.get(
    '/simulator/config',
    { schema: { ...common, response: { ...errors, 200: { type: 'object', additionalProperties: true } } } },
    async (_request, reply) => {
      if (!config.SIMULATOR_ENABLED)
        return problem(reply, _request, 409, 'The simulator is disabled by configuration');
      return {
        bounds: {
          maxEventsPerRun: config.SIMULATOR_MAX_EVENTS,
          maxRatePerSecond: config.SIMULATOR_MAX_RATE,
        },
        running: app.simulator.running,
      };
    },
  );

  app.post(
    '/simulator/preview',
    {
      schema: {
        ...common,
        body: json(PreviewRequestSchema),
        response: { ...errors, 200: { type: 'object', additionalProperties: true } },
      },
    },
    async (request, reply) => {
      const parsed = PreviewRequestSchema.safeParse(request.body);
      if (!parsed.success) throw new IngestError('invalid', 400);
      try {
        return app.simulator.preview(parsed.data.request, parsed.data.limit);
      } catch (cause) {
        if (cause instanceof SimulationInputError) return problem(reply, request, 400, cause.message);
        if (cause instanceof SimulationConflictError) return problem(reply, request, 409, cause.message);
        throw cause;
      }
    },
  );

  const start = (payload: unknown, request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    if (!config.SIMULATOR_ENABLED) return problem(reply, request, 409, 'The simulator is disabled by configuration');
    const parsed = SimulationRequestSchema.safeParse(payload);
    if (!parsed.success) throw new IngestError('invalid', 400);
    try {
      return reply.code(202).send(app.simulator.start(parsed.data));
    } catch (cause) {
      if (cause instanceof SimulationInputError) return problem(reply, request, 400, cause.message);
      if (cause instanceof SimulationConflictError) return problem(reply, request, 409, cause.message);
      throw cause;
    }
  };

  app.post(
    '/simulator/runs',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        ...common,
        body: json(SimulationRequestSchema),
        response: { ...errors, 202: { type: 'object', additionalProperties: true } },
      },
    },
    async (request, reply) => start(request.body, request, reply),
  );

  app.post(
    '/simulator/scenarios',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        ...common,
        body: json(SimulationRequestSchema),
        response: { ...errors, 202: { type: 'object', additionalProperties: true } },
      },
    },
    async (request, reply) => start({ ...(request.body as object), kind: 'scenario' }, request, reply),
  );

  app.post(
    '/simulator/load',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        ...common,
        body: json(SimulationRequestSchema),
        response: { ...errors, 202: { type: 'object', additionalProperties: true } },
      },
    },
    async (request, reply) => start({ ...(request.body as object), kind: 'load' }, request, reply),
  );

  app.post(
    '/simulator/replay',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        ...common,
        body: json(SimulationRequestSchema),
        response: { ...errors, 202: { type: 'object', additionalProperties: true } },
      },
    },
    async (request, reply) => start({ ...(request.body as object), kind: 'replay' }, request, reply),
  );

  app.get(
    '/simulator/runs',
    {
      schema: {
        ...common,
        querystring: json(listQuery),
        response: { ...errors, 200: { type: 'object', additionalProperties: true } },
      },
    },
    async (request) => {
      const parsed = listQuery.safeParse(request.query);
      if (!parsed.success) throw new IngestError('invalid', 400);
      return app.simulator.list(parsed.data.limit, parsed.data.before);
    },
  );

  app.get(
    '/simulator/runs/:runId',
    { schema: { ...common, params: json(runParams), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } },
    async (request, reply) => {
      const parsed = runParams.safeParse(request.params);
      if (!parsed.success) throw new IngestError('invalid', 400);
      const run = app.simulator.status(parsed.data.runId);
      return run ?? problem(reply, request, 404, 'Simulation run not found');
    },
  );

  app.post(
    '/simulator/runs/:runId/cancel',
    { schema: { ...common, params: json(runParams), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } },
    async (request, reply) => {
      const parsed = runParams.safeParse(request.params);
      if (!parsed.success) throw new IngestError('invalid', 400);
      const run = app.simulator.cancel(parsed.data.runId);
      return run ?? problem(reply, request, 404, 'Simulation run not found');
    },
  );
}
