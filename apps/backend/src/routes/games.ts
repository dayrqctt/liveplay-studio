import { ActionType, CapabilityParameterSchema, GameIdSchema, GameSchema, GameSessionSchema, GameSessionStateSchema, GameUpdateSchema, SessionPlayerSchema, SessionRecoverySchema } from '@liveplay/shared-protocol';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { IngestError } from '../modules/events/normalize.js';
import { GameConflictError, GameStateError } from '../modules/games/repository.js';

const gameParams = z.strictObject({ gameId: GameIdSchema });
const sessionParams = z.strictObject({ sessionId: z.uuid() });
const playerParams = z.strictObject({ sessionId: z.uuid(), playerId: z.string().min(1).max(128) });
const capabilityParams = z.strictObject({ gameId: GameIdSchema, actionType: ActionType });
const paging = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(25), before: z.iso.datetime().optional() });
const sessionsPaging = paging.extend({ gameId: GameIdSchema.optional(), state: GameSessionStateSchema.optional() });
const capabilityBody = z.strictObject({ parameters: z.record(z.string().min(1).max(64), CapabilityParameterSchema) });
const credentialParams = z.strictObject({ sessionId: z.uuid(), credentialId: z.uuid() });
const credentialBody = z.strictObject({ expiresInSeconds: z.number().int().min(60).max(60 * 60 * 24 * 30), label: z.string().trim().max(128).default('') });
const deliveryQuery = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(25), status: z.enum(['pending', 'dispatched', 'accepted', 'completed', 'failed', 'expired']).optional() });
const empty = z.strictObject({});
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties) });
const error = object({ error: object({ code: { type: 'string' }, message: { type: 'string' } }), requestId: { type: 'string' } });
const errors = { 400: error, 401: error, 404: error, 409: error };
const common = { tags: ['games'], security: [{ bearerAuth: [] }] };
const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });
const parse = <T>(schema: z.ZodType<T>, data: unknown): T => { const result = schema.safeParse(data); if (!result.success) throw new IngestError('invalid', 400); return result.data; };
function problem(reply: FastifyReply, request: FastifyRequest, status: number, message: string) {
  return reply.code(status).send({ error: { code: status === 404 ? 'NOT_FOUND' : status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message }, requestId: request.id });
}
function operation<T>(reply: FastifyReply, request: FastifyRequest, fn: () => T): T | ReturnType<typeof problem> {
  try { return fn(); } catch (error) {
    if (error instanceof GameConflictError || error instanceof GameStateError) return problem(reply, request, 409, error.message);
    throw error;
  }
}

export async function gameRoutes(app: FastifyInstance, config: AppConfig) {
  app.addHook('onRequest', authenticate(config));
  app.setValidatorCompiler(() => () => true);
  app.get('/games', { schema: { ...common, querystring: json(paging), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request) => {
    const query = parse(paging, request.query); return app.games.listGames(query.limit, query.before);
  });
  app.post('/games', { schema: { ...common, body: json(GameSchema), response: { ...errors, 201: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const body = parse(GameSchema, request.body); const result = operation(reply, request, () => app.games.createGame(body));
    return reply.sent ? result : reply.code(201).send(result);
  });
  app.get('/games/:gameId', { schema: { ...common, params: json(gameParams), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const game = app.games.getGame(parse(gameParams, request.params).gameId); return game ?? problem(reply, request, 404, 'Game not found');
  });
  app.patch('/games/:gameId', { schema: { ...common, params: json(gameParams), body: json(GameUpdateSchema), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const id = parse(gameParams, request.params).gameId, body = parse(GameUpdateSchema, request.body); const result = operation(reply, request, () => app.games.updateGame(id, body));
    if (reply.sent) return result; return result ?? problem(reply, request, 404, 'Game not found');
  });
  app.get('/games/:gameId/capabilities', { schema: { ...common, params: json(gameParams), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const id = parse(gameParams, request.params).gameId; if (!app.games.getGame(id)) return problem(reply, request, 404, 'Game not found'); return { items: app.games.listCapabilities(id) };
  });
  app.put('/games/:gameId/capabilities/:actionType', { schema: { ...common, params: json(capabilityParams), body: json(capabilityBody), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const params = parse(capabilityParams, request.params), body = parse(capabilityBody, request.body); const capability = app.games.putCapability(params.gameId, { ...body, actionType: params.actionType });
    return capability ?? problem(reply, request, 404, 'Game not found');
  });
  app.delete('/games/:gameId/capabilities/:actionType', { schema: { ...common, params: json(capabilityParams), response: { ...errors, 204: { type: 'null' } } } }, async (request, reply) => {
    const params = parse(capabilityParams, request.params); if (!app.games.removeCapability(params.gameId, params.actionType)) return problem(reply, request, 404, 'Game capability not found'); return reply.code(204).send();
  });
  app.get('/game-sessions', { schema: { ...common, querystring: json(sessionsPaging), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request) => {
    const query = parse(sessionsPaging, request.query); return app.games.listSessions(query.limit, {
      ...(query.before ? { before: query.before } : {}), ...(query.gameId ? { gameId: query.gameId } : {}),
      ...(query.state ? { state: query.state } : {}),
    });
  });
  app.post('/game-sessions', { schema: { ...common, body: json(GameSessionSchema), response: { ...errors, 201: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const body = parse(GameSessionSchema, request.body); if (!app.games.getGame(body.gameId)) return problem(reply, request, 404, 'Game not found'); const result = operation(reply, request, () => app.games.createSession(body));
    return reply.sent ? result : reply.code(201).send(result);
  });
  app.get('/game-sessions/:sessionId', { schema: { ...common, params: json(sessionParams), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const session = app.games.getSession(parse(sessionParams, request.params).sessionId); return session ?? problem(reply, request, 404, 'Game session not found');
  });
  for (const transition of ['start', 'stop'] as const) app.post(`/game-sessions/:sessionId/${transition}`, { schema: { ...common, params: json(sessionParams), body: json(empty), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const id = parse(sessionParams, request.params).sessionId; parse(empty, request.body ?? {}); const result = operation(reply, request, () => app.games.transitionSession(id, transition));
    if (reply.sent) return result; return result ?? problem(reply, request, 404, 'Game session not found');
  });
  app.post('/game-sessions/:sessionId/recover', { schema: { ...common, params: json(sessionParams), body: json(SessionRecoverySchema), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const id = parse(sessionParams, request.params).sessionId, body = parse(SessionRecoverySchema, request.body); const result = operation(reply, request, () => app.games.transitionSession(id, 'recover', body.metadata));
    if (reply.sent) return result; return result ?? problem(reply, request, 404, 'Game session not found');
  });
  app.get('/game-sessions/:sessionId/players', { schema: { ...common, params: json(sessionParams), querystring: json(paging), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const id = parse(sessionParams, request.params).sessionId, query = parse(paging, request.query); const players = app.games.listPlayers(id, query.limit, query.before); return players ?? problem(reply, request, 404, 'Game session not found');
  });
  app.post('/game-sessions/:sessionId/players', { schema: { ...common, params: json(sessionParams), body: json(SessionPlayerSchema), response: { ...errors, 201: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const id = parse(sessionParams, request.params).sessionId, body = parse(SessionPlayerSchema, request.body); const result = operation(reply, request, () => app.games.joinPlayer(id, body));
    if (reply.sent) return result; return result ? reply.code(201).send(result) : problem(reply, request, 404, 'Game session not found');
  });
  app.delete('/game-sessions/:sessionId/players/:playerId', { schema: { ...common, params: json(playerParams), response: { ...errors, 204: { type: 'null' } } } }, async (request, reply) => {
    const params = parse(playerParams, request.params); const player = app.games.leavePlayer(params.sessionId, params.playerId); if (!player) return problem(reply, request, 404, 'Joined player not found'); return reply.code(204).send();
  });
  app.get('/game-sessions/:sessionId/credentials', { schema: { ...common, params: json(sessionParams), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const sessionId = parse(sessionParams, request.params).sessionId;
    if (!app.games.getSession(sessionId)) return problem(reply, request, 404, 'Game session not found');
    return { items: app.gameCredentials.list(sessionId) };
  });
  app.post('/game-sessions/:sessionId/credentials', { schema: { ...common, params: json(sessionParams), body: json(credentialBody), response: { ...errors, 201: { type: 'object', additionalProperties: true } } } }, async (request, reply) => {
    const sessionId = parse(sessionParams, request.params).sessionId; const body = parse(credentialBody, request.body);
    if (!app.games.getSession(sessionId)) return problem(reply, request, 404, 'Game session not found');
    // The returned bearer is intentionally one-time: subsequent reads expose metadata only.
    return reply.code(201).send(app.gameCredentials.issue(sessionId, body.expiresInSeconds, body.label));
  });
  app.post('/game-sessions/:sessionId/credentials/:credentialId/revoke', { schema: { ...common, params: json(credentialParams), response: { ...errors, 204: { type: 'null' } } } }, async (request, reply) => {
    const params = parse(credentialParams, request.params);
    if (!app.gameCredentials.revoke(params.sessionId, params.credentialId)) return problem(reply, request, 404, 'Active credential not found');
    app.gameGateway.disconnectCredential(params.credentialId);
    return reply.code(204).send();
  });
  app.get('/game-connections', { schema: { ...common, response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async () => app.gameGateway.status());
  app.get('/commands/deliveries', { schema: { ...common, querystring: json(deliveryQuery), response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async (request) => {
    const query = parse(deliveryQuery, request.query); return app.commands.deliveries(query.limit, query.status);
  });
  app.get('/commands/metrics', { schema: { ...common, response: { ...errors, 200: { type: 'object', additionalProperties: true } } } }, async () => app.commands.metrics(app.gameGateway.connectedCount));
}
