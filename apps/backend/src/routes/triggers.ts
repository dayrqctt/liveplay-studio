import { SourceEventSchema, type NormalizedEvent } from '@liveplay/shared-protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { IngestError } from '../modules/events/normalize.js';
import { CreateRuleSchema, UpdateRuleSchema } from '../modules/triggers/schema.js';

const id = z.strictObject({ id: z.uuid() });
const actionId = z.strictObject({ actionId: z.uuid() });
const ruleList = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(25), before: z.iso.datetime().optional() });
const actionList = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(25), before: z.iso.datetime().optional(), status: z.enum(['pending', 'processing', 'delivered', 'failed']).optional(), eventId: z.uuid().optional() });
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties) });
const error = object({ error: object({ code: { type: 'string' }, message: { type: 'string' } }), requestId: { type: 'string' } });
const errors = { 400: error, 401: error, 404: error, 409: error };
const common = { tags: ['triggers'], security: [{ bearerAuth: [] }] };
const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });
const problem = (reply: import('fastify').FastifyReply, request: import('fastify').FastifyRequest, status: number, message: string) => reply.code(status).send({ error: { code: status === 404 ? 'NOT_FOUND' : status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message }, requestId: request.id });

export async function triggerRoutes(app: FastifyInstance, config: AppConfig) {
  app.addHook('onRequest', authenticate(config));
  app.setValidatorCompiler(() => () => true);
  app.get('/triggers', { schema: { ...common, querystring: json(ruleList), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request) => {
    const parsed = ruleList.safeParse(request.query); if (!parsed.success) throw new IngestError('invalid', 400);
    return app.triggers.rules.list(parsed.data.limit, parsed.data.before);
  });
  app.post('/triggers', { schema: { ...common, body: json(CreateRuleSchema), response: { ...errors, 201: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const parsed = CreateRuleSchema.safeParse(request.body); if (!parsed.success) throw new IngestError('invalid', 400);
    try { return reply.code(201).send(app.triggers.rules.create(parsed.data)); } catch { return problem(reply, request, 409, 'A trigger rule with that name already exists'); }
  });
  app.get('/triggers/:id', { schema: { ...common, params: json(id), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const parsed = id.safeParse(request.params); if (!parsed.success) throw new IngestError('invalid', 400);
    const rule = app.triggers.rules.get(parsed.data.id); return rule ?? problem(reply, request, 404, 'Trigger rule not found');
  });
  app.patch('/triggers/:id', { schema: { ...common, params: json(id), body: json(UpdateRuleSchema), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const parsedId = id.safeParse(request.params), parsed = UpdateRuleSchema.safeParse(request.body); if (!parsedId.success || !parsed.success) throw new IngestError('invalid', 400);
    try { const rule = app.triggers.rules.update(parsedId.data.id, parsed.data); return rule ?? problem(reply, request, 404, 'Trigger rule not found'); } catch { return problem(reply, request, 409, 'A trigger rule with that name already exists'); }
  });
  app.delete('/triggers/:id', { schema: { ...common, params: json(id), response: { ...errors, 204: { type: 'null' } } } }, async (request, reply) => {
    const parsed = id.safeParse(request.params); if (!parsed.success) throw new IngestError('invalid', 400);
    if (!app.triggers.rules.archive(parsed.data.id)) return problem(reply, request, 404, 'Trigger rule not found');
    return reply.code(204).send();
  });
  app.post('/triggers/:id/enable', { schema: { ...common, params: json(id), body: json(z.strictObject({ enabled: z.boolean() })), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const parsedId = id.safeParse(request.params), body = z.strictObject({ enabled: z.boolean() }).safeParse(request.body); if (!parsedId.success || !body.success) throw new IngestError('invalid', 400);
    const rule = app.triggers.rules.update(parsedId.data.id, { enabled: body.data.enabled }); return rule ?? problem(reply, request, 404, 'Trigger rule not found');
  });
  app.post('/triggers/dry-run', { schema: { ...common, body: json(SourceEventSchema), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request) => {
    const source = SourceEventSchema.safeParse(request.body); if (!source.success) throw new IngestError('invalid', 400);
    const event: NormalizedEvent = { ...source.data, eventId: crypto.randomUUID(), receivedAt: new Date().toISOString(), schemaVersion: '1.0.0' };
    const gift = event.eventType === 'gift' ? (event.payload.mode === 'single' ? { delta: event.payload.count, total: event.payload.count, finalized: true, reason: 'single' as const } : event.payload.final ? { delta: event.payload.count, total: event.payload.count, finalized: true, reason: 'source' as const } : { delta: event.payload.count, total: event.payload.count, finalized: false }) : undefined;
    return { dryRun: true, results: app.triggers.dryRun(event, gift) };
  });
  app.get('/actions', { schema: { ...common, querystring: json(actionList), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request) => { const parsed = actionList.safeParse(request.query); if (!parsed.success) throw new IngestError('invalid', 400); const { limit, before, status, eventId } = parsed.data; return app.triggers.actions({ limit, ...(before ? { before } : {}), ...(status ? { status } : {}), ...(eventId ? { eventId } : {}) }); });
  app.get('/actions/:actionId', { schema: { ...common, params: json(actionId), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => { const parsed = actionId.safeParse(request.params); if (!parsed.success) throw new IngestError('invalid', 400); const action = app.triggers.action(parsed.data.actionId); return action ?? problem(reply, request, 404, 'Action not found'); });
  app.post('/actions/:actionId/retry', { schema: { ...common, params: json(actionId), response: { ...errors, 202: { type: 'object', additionalProperties: true } } } }, async (request, reply) => { const parsed = actionId.safeParse(request.params); if (!parsed.success) throw new IngestError('invalid', 400); if (!app.triggers.retry(parsed.data.actionId)) return problem(reply, request, 409, 'Action is not eligible for retry'); return reply.code(202).send({ actionId: parsed.data.actionId, queued: true }); });
  app.get('/triggers/metrics', { schema: { ...common, response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async () => app.triggers.stats());
}
