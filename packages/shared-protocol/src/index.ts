import { z } from 'zod';

export const PROTOCOL_VERSION = '1.0.0' as const;
export const ClientIdentificationSchema = z
  .object({
    clientId: z.string().min(1).max(128),
    clientName: z.string().min(1).max(128),
    clientVersion: z.string().min(1).max(64),
    gameId: z.string().max(128).optional(),
    sessionId: z.string().uuid().optional(),
    capabilities: z.array(z.string().min(1).max(64)).max(64).default([]),
  })
  .strict();
export const HandshakeSchema = z
  .object({ protocolVersion: z.literal(PROTOCOL_VERSION), client: ClientIdentificationSchema })
  .strict();
export const EventEnvelopeSchema = z
  .object({
    protocolVersion: z.literal(PROTOCOL_VERSION),
    messageId: z.string().uuid(),
    type: z.string().min(1).max(128),
    timestamp: z.string().datetime(),
    sessionId: z.string().uuid().optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();
export const GameCommandSchema = z
  .object({
    protocolVersion: z.literal(PROTOCOL_VERSION),
    commandId: z.string().uuid(),
    sessionId: z.string().uuid(),
    gameId: z.string().min(1).max(128),
    action: z.string().min(1).max(128),
    payload: z.record(z.string(), z.unknown()),
    issuedAt: z.string().datetime(),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();
export const CommandAcknowledgmentSchema = z
  .object({
    protocolVersion: z.literal(PROTOCOL_VERSION),
    commandId: z.string().uuid(),
    status: z.enum(['accepted', 'completed', 'rejected']),
    receivedAt: z.string().datetime(),
    message: z.string().max(500).optional(),
  })
  .strict();
export const ProtocolErrorSchema = z
  .object({
    protocolVersion: z.literal(PROTOCOL_VERSION),
    code: z.string().min(1).max(64),
    message: z.string().min(1).max(500),
    correlationId: z.string().max(128).optional(),
  })
  .strict();
export const HeartbeatSchema = z
  .object({ protocolVersion: z.literal(PROTOCOL_VERSION), timestamp: z.string().datetime() })
  .strict();
export const SessionIdentificationSchema = z
  .object({
    sessionId: z.string().uuid(),
    gameId: z.string().min(1).max(128),
    startedAt: z.string().datetime(),
  })
  .strict();
export type ClientIdentification = z.infer<typeof ClientIdentificationSchema>;
export type Handshake = z.infer<typeof HandshakeSchema>;
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;
export type GameCommand = z.infer<typeof GameCommandSchema>;
export type CommandAcknowledgment = z.infer<typeof CommandAcknowledgmentSchema>;
export type ProtocolError = z.infer<typeof ProtocolErrorSchema>;
export * from './events.js';
export * from './actions.js';
export * from './games.js';
