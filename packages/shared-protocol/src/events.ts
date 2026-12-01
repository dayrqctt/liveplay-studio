import { z } from 'zod';
import { ConnectorNotice } from './connectors.js';
const id = z.string().min(1).max(128);
const count = z.number().int().positive().max(1_000_000);
export const eventTypes = [
  'gift',
  'like',
  'comment',
  'follow',
  'share',
  'join',
  'subscribe',
  'stream.start',
  'stream.end',
] as const;
export const EventType = z.enum(eventTypes);
const common = {
  source: id,
  streamId: id,
  sourceEventId: id.optional(),
  userId: id.optional(),
  username: id.optional(),
  displayName: id.optional(),
  avatarUrl: z
    .url({ protocol: /^https$/ })
    .max(512)
    .optional(),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  metadata: z.strictObject({ locale: z.string().max(24).optional() }).optional(),
};
const empty = z.strictObject({});
const gift = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('single'), giftId: id, count }),
  z.strictObject({
    mode: z.literal('streak'),
    giftId: id,
    streakId: id,
    count,
    final: z.boolean(),
  }),
]);
function variant<T extends (typeof eventTypes)[number], P extends z.ZodType>(type: T, payload: P) {
  return z.strictObject({ ...common, eventType: z.literal(type), payload });
}
const variants = [
  variant('gift', gift),
  variant('like', z.strictObject({ count })),
  variant('comment', z.strictObject({ text: z.string().min(1).max(2000) })),
  variant('follow', empty),
  variant('share', empty),
  variant('join', empty),
  variant('subscribe', empty),
  variant('stream.start', empty),
  variant('stream.end', empty),
] as const;
const union = z.discriminatedUnion('eventType', variants);
function identifiable(e: z.infer<typeof union>) {
  return e.eventType !== 'gift' || e.payload.mode !== 'streak' || !!e.userId;
}
export const SourceEventSchema = union.refine(identifiable, 'A streak requires userId');
const stamps = z.strictObject({
  schemaVersion: z.literal('1.0.0'),
  eventId: z.uuid(),
  receivedAt: z.iso.datetime(),
});
export const NormalizedEventSchema = z
  .intersection(
    z.object({ ...stamps.shape }).passthrough(),
    z.preprocess((v) => {
      if (!v || typeof v !== 'object') return v;
      const copy = { ...v } as Record<string, unknown>;
      for (const k of Object.keys(stamps.shape)) delete copy[k];
      return copy;
    }, SourceEventSchema),
  )
  .transform((v) => ({ ...v }) as NormalizedEvent);
export type NormalizedEvent = z.infer<typeof SourceEventSchema> & z.infer<typeof stamps>;
export const MonitorSubscription = z.strictObject({ protocolVersion: z.literal('1.0.0') });
export const MonitorNotice = z.discriminatedUnion('type', [
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.enum(['event.accepted', 'event.processed', 'event.failed']),
    eventId: z.uuid(),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.literal('event.rejected'),
    reason: z.enum(['invalid', 'oversize', 'full', 'closing']),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.literal('queue.status'),
    depth: z.int().nonnegative(),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.enum(['trigger.matched', 'trigger.skipped']),
    eventId: z.uuid(),
    ruleId: z.uuid(),
    ruleRevision: z.int().positive(),
    reason: z.enum(['condition', 'cooldown', 'threshold']).optional(),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.literal('action.queued'),
    actionId: z.uuid(),
    eventId: z.uuid(),
    ruleId: z.uuid(),
  }),
  z.strictObject({
    protocolVersion: z.literal('1.0.0'),
    type: z.enum(['action.delivered', 'action.failed']),
    actionId: z.uuid(),
    terminal: z.boolean().optional(),
  }),
  ...ConnectorNotice.options,
]);
