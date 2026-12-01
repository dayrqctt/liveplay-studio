import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { IngestError } from '../modules/events/normalize.js';
import { ConnectionConflict } from '../modules/tiktok/manager.js';

const base = '/tiktok/connections';
const params = z.strictObject({ connectionId: z.uuid() });
const empty = z.strictObject({});
const input = z.strictObject({
  username: z
    .string()
    .regex(/^@?[a-zA-Z0-9_][a-zA-Z0-9_.]{0,23}$/)
    .refine((value) => !value.endsWith('.'))
    .transform((value) => value.replace(/^@/, '').toLowerCase()),
});
const common = { tags: ['tiktok'], security: [{ bearerAuth: [] }] };
const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });

function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new IngestError('invalid', 400);
  return result.data;
}

function problem(reply: FastifyReply, request: FastifyRequest, status: 404 | 409, message: string) {
  return reply.code(status).send({
    error: { code: status === 404 ? 'NOT_FOUND' : 'CONFLICT', message },
    requestId: request.id,
  });
}

export async function tiktokRoutes(app: FastifyInstance, config: AppConfig) {
  app.addHook('onRequest', authenticate(config));
  app.setValidatorCompiler(() => () => true);
  app.addHook('preValidation', async (request) => {
    validate(empty, request.query);
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ConnectionConflict) return problem(reply, request, 409, error.message);
    throw error;
  });
  const id = (request: FastifyRequest) => validate(params, request.params).connectionId;
  const missing = (reply: FastifyReply, request: FastifyRequest) =>
    problem(reply, request, 404, 'TikTok connection not found');
  const withId = { schema: { ...common, params: json(params) } };

  app.get(base, { schema: common }, async () => ({ items: app.tiktok.list() }));
  app.post(base, { schema: { ...common, body: json(input) } }, async (request, reply) => {
    const { username } = validate(input, request.body);
    return reply.code(201).send(app.tiktok.create(username));
  });
  app.get(`${base}/:connectionId`, withId, async (request, reply) => {
    return app.tiktok.get(id(request)) ?? missing(reply, request);
  });
  app.get(`${base}/:connectionId/metrics`, withId, async (request, reply) => {
    return app.tiktok.metrics(id(request)) ?? missing(reply, request);
  });
  app.post(
    `${base}/:connectionId/connect`,
    {
      ...withId,
      config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      validate(empty, request.body === undefined ? {} : request.body);
      const row = app.tiktok.connect(id(request));
      return row ? reply.code(202).send(row) : missing(reply, request);
    },
  );
  app.post(`${base}/:connectionId/disconnect`, withId, async (request, reply) => {
    validate(empty, request.body === undefined ? {} : request.body);
    return (await app.tiktok.disconnect(id(request))) ?? missing(reply, request);
  });
  app.delete(`${base}/:connectionId`, withId, async (request, reply) => {
    validate(empty, request.body === undefined ? {} : request.body);
    return app.tiktok.remove(id(request)) ? reply.code(204).send() : missing(reply, request);
  });
}
