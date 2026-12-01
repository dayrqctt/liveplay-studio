import { z } from 'zod';
import { ActionType } from './actions.js';
import { GAME_PROTOCOL_VERSION, GameIdSchema, GameVersionSchema } from './games.js';

const iso = z.iso.datetime();
const payload = z.record(z.string().min(1).max(64), z.unknown()).superRefine((value, ctx) => {
  if (Object.keys(value).length > 32) ctx.addIssue({ code: 'custom', message: 'At most 32 payload fields are allowed' });
});

/** A stable command ID and idempotency key are reused on every redelivery. */
export const CommandEnvelopeSchema = z.object({
  protocolVersion: z.literal(GAME_PROTOCOL_VERSION),
  commandId: z.uuid(),
  idempotencyKey: z.string().min(1).max(512),
  sessionId: z.uuid(),
  gameId: GameIdSchema,
  playerId: z.string().min(1).max(128).optional(),
  action: ActionType,
  payload,
  issuedAt: iso,
  expiresAt: iso,
}).strict();

export const GameHandshakeSchema = z.object({
  protocolVersion: z.literal(GAME_PROTOCOL_VERSION),
  gameId: GameIdSchema,
  sessionId: z.uuid(),
  gameVersion: GameVersionSchema,
  clientId: z.string().min(1).max(128),
  clientName: z.string().min(1).max(128),
  clientVersion: z.string().min(1).max(64),
}).strict();

export const CommandAcknowledgmentSchema = z.object({
  protocolVersion: z.literal(GAME_PROTOCOL_VERSION),
  commandId: z.uuid(),
  status: z.enum(['accepted', 'completed', 'failed']),
  receivedAt: iso,
  message: z.string().max(500).optional(),
}).strict();

export const GameHeartbeatSchema = z.object({ protocolVersion: z.literal(GAME_PROTOCOL_VERSION), timestamp: iso }).strict();
export const GameProtocolErrorCode = z.enum([
  'UNAUTHORIZED', 'INVALID_HANDSHAKE', 'INACTIVE_SESSION', 'UNSUPPORTED_VERSION',
  'INVALID_ACK', 'COMMAND_EXPIRED', 'COMMAND_NOT_FOUND', 'SESSION_MISMATCH', 'DUPLICATE_CONNECTION',
]);
export const GameProtocolErrorSchema = z.object({
  protocolVersion: z.literal(GAME_PROTOCOL_VERSION),
  code: GameProtocolErrorCode,
  message: z.string().min(1).max(500),
  commandId: z.uuid().optional(),
}).strict();

export type CommandEnvelope = z.infer<typeof CommandEnvelopeSchema>;
export type GameHandshake = z.infer<typeof GameHandshakeSchema>;
export type CommandAcknowledgment = z.infer<typeof CommandAcknowledgmentSchema>;
export type GameProtocolError = z.infer<typeof GameProtocolErrorSchema>;
