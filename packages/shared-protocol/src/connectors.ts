import { z } from 'zod';

export const ConnectorState = z.enum([
  'idle',
  'connecting',
  'connected',
  'reconnecting',
  'offline',
  'failed',
  'stopping',
  'stopped',
]);
export type ConnectorState = z.infer<typeof ConnectorState>;

/** Sanitized, bounded reasons. Upstream messages and payloads are never forwarded. */
export const ConnectorErrorCode = z.enum([
  'invalid_username',
  'offline',
  'network',
  'rate_limited',
  'auth_required',
  'unsupported_response',
  'connector_unavailable',
  'queue_full',
  'unsupported_event',
  'missing_identity',
  'duplicate_room',
  'process_restart',
  'internal',
]);
export type ConnectorErrorCode = z.infer<typeof ConnectorErrorCode>;

export const ConnectorCountersSchema = z.strictObject({
  received: z.int().nonnegative(),
  mapped: z.int().nonnegative(),
  accepted: z.int().nonnegative(),
  duplicates: z.int().nonnegative(),
  rejected: z.int().nonnegative(),
  dropped: z.int().nonnegative(),
  unsupported: z.int().nonnegative(),
});
export type ConnectorCounters = z.infer<typeof ConnectorCountersSchema>;

export const ConnectorNotice = z.discriminatedUnion('type', [
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.literal('connector.state'),
    connectionId: z.uuid(),
    state: ConnectorState,
    streamState: z.enum(['unknown', 'live', 'ended']),
    reconnectAttempts: z.int().nonnegative(),
    streamId: z.string().max(128).optional(),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.literal('connector.metrics'),
    connectionId: z.uuid(),
    counters: ConnectorCountersSchema,
    queueDepth: z.int().nonnegative(),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.literal('connector.error'),
    connectionId: z.uuid(),
    code: ConnectorErrorCode,
  }),
]);
export type ConnectorNotice = z.infer<typeof ConnectorNotice>;
