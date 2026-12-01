import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { SourceEventSchema, EventType } from '@liveplay/shared-protocol';
import { authenticate } from '../middleware/auth.js';
import { IngestError } from '../modules/events/normalize.js';
import type { AppConfig } from '../config/env.js';
const time = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString());
const history = z
  .strictObject({
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    streamId: z.string().min(1).max(128).optional(),
    eventType: EventType.optional(),
    from: time.optional(),
    to: time.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to);
const id = z.strictObject({ eventId: z.uuid() });
export async function eventRoutes(app: FastifyInstance, c: AppConfig) {
  app.addHook('onRequest', authenticate(c));
  app.addHook('onError', async (req, _reply, error) => {
    if (req.routeOptions.url?.endsWith('/events/ingest') && !(error instanceof IngestError)) {
      if (error.statusCode === 413) app.events.reject('oversize', true);
      else if (error.statusCode === 400 || error.statusCode === 415)
        app.events.reject('invalid', true);
    }
  });
  const scalar = (type: string) => ({ type });
  const object = (properties: Record<string, unknown>) => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
  });
  const receipt = object({
    eventId: { type: 'string', format: 'uuid' },
    duplicate: scalar('boolean'),
  });
  const record = object({
    event: { type: 'object', additionalProperties: true },
    status: { type: 'string', enum: ['pending', 'processed', 'failed'] },
    attempts: scalar('integer'),
    failure: { type: ['string', 'null'] },
    gift: { type: ['object', 'null'], additionalProperties: true },
  });
  const queue = object(
    Object.fromEntries(
      ['depth', 'active', 'capacity', 'workers'].map((k) => [k, scalar('integer')]),
    ),
  );
  const error = object({
    error: object({ code: scalar('string'), message: scalar('string') }),
    requestId: scalar('string'),
  });
  const errors = { 400: error, 401: error, 404: error, 413: error, 429: error, 503: error };
  const common = { tags: ['events'], security: [{ bearerAuth: [] }] };
  const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });
  // Zod in the handlers is authoritative. Keep Fastify from coercing or stripping inputs.
  app.setValidatorCompiler(() => () => true);
  app.post(
    '/events/ingest',
    {
      bodyLimit: c.EVENT_MAX_BYTES,
      config: { rateLimit: { max: 6000, timeWindow: '1 minute' } },
      schema: {
        ...common,
        body: json(SourceEventSchema),
        response: { ...errors, 200: receipt, 202: receipt },
        description: '202 committed, 200 duplicate, 400 invalid, 413 oversized, 503 retry later.',
      },
    },
    async (req, reply) => {
      try {
        const result = app.events.ingest(req.body);
        return reply.code(result.duplicate ? 200 : 202).send(result);
      } catch (e) {
        if (e instanceof IngestError && e.statusCode === 503) reply.header('Retry-After', '1');
        throw e;
      }
    },
  );
  app.get(
    '/events',
    {
      schema: {
        ...common,
        querystring: json(history),
        response: {
          ...errors,
          200: object({
            items: { type: 'array', items: record },
            nextBefore: { type: ['integer', 'null'] },
          }),
        },
      },
    },
    async (req) => {
      const parsed = history.safeParse(req.query);
      if (!parsed.success) throw new IngestError('invalid', 400);
      return app.events.history(parsed.data);
    },
  );
  app.get(
    '/events/:eventId',
    { schema: { ...common, params: json(id), response: { ...errors, 200: record } } },
    async (req, reply) => {
      const parsed = id.safeParse(req.params);
      if (!parsed.success) throw new IngestError('invalid', 400);
      const row = app.events.get(parsed.data.eventId);
      if (!row)
        return reply
          .code(404)
          .send({ error: { code: 'NOT_FOUND', message: 'Event not found' }, requestId: req.id });
      return row;
    },
  );
  app.get(
    '/events/stats',
    {
      schema: {
        ...common,
        response: { ...errors, 200: { type: 'object', additionalProperties: true } },
      },
    },
    async () => app.events.stats(),
  );
  app.get(
    '/events/queue/status',
    { schema: { ...common, response: { ...errors, 200: queue } } },
    async () => app.events.queue(),
  );
}
