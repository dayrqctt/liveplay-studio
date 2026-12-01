import { EventType } from '@liveplay/shared-protocol';
import { z } from 'zod';

const id = z.string().min(1).max(128);
const time = z.iso.datetime({ offset: true });

/** Percent weights for generated event types. Zero removes a type from the mix. */
export const SimulationMixSchema = z
  .strictObject({
    gift: z.number().int().min(0).max(1000).default(20),
    like: z.number().int().min(0).max(1000).default(30),
    comment: z.number().int().min(0).max(1000).default(20),
    follow: z.number().int().min(0).max(1000).default(10),
    share: z.number().int().min(0).max(1000).default(10),
    join: z.number().int().min(0).max(1000).default(5),
    subscribe: z.number().int().min(0).max(1000).default(5),
  })
  .refine(
    (mix) => Object.values(mix).some((weight) => weight > 0),
    'At least one event type weight must be positive',
  );

export type SimulationMix = z.infer<typeof SimulationMixSchema>;

export const GiftSettingsSchema = z
  .strictObject({
    streakRatio: z.number().min(0).max(1).default(0.5),
    minCount: z.number().int().min(1).max(1_000_000).default(1),
    maxCount: z.number().int().min(1).max(1_000_000).default(5),
    maxUpdates: z.number().int().min(1).max(50).default(4),
  })
  .refine((value) => value.minCount <= value.maxCount, 'minCount must not exceed maxCount');

export type GiftSettings = z.infer<typeof GiftSettingsSchema>;

export const SimulationStreamSchema = z.strictObject({
  streamId: id,
  users: z.number().int().min(1).max(500).default(5),
  events: z.number().int().min(1).max(5000).default(50),
});

export const ScenarioRequestSchema = z.strictObject({
  kind: z.literal('scenario'),
  seed: z.number().int().min(0).max(0xffffffff).default(1),
  streams: z.array(SimulationStreamSchema).min(1).max(8),
  mix: SimulationMixSchema.default({ gift: 20, like: 30, comment: 20, follow: 10, share: 10, join: 5, subscribe: 5 }),
  gifts: GiftSettingsSchema.default({ streakRatio: 0.5, minCount: 1, maxCount: 5, maxUpdates: 4 }),
});

export const LoadRequestSchema = z.strictObject({
  kind: z.literal('load'),
  seed: z.number().int().min(0).max(0xffffffff).default(1),
  streams: z.array(id).min(1).max(8),
  users: z.number().int().min(1).max(500).default(10),
  ratePerSecond: z.number().int().min(1).max(2000).default(20),
  durationSeconds: z.number().int().min(1).max(300).default(5),
  /** Every Nth submission repeats the previous event to exercise deduplication. 0 disables. */
  duplicateEvery: z.number().int().min(0).max(100).default(10),
  mix: SimulationMixSchema.default({ gift: 20, like: 30, comment: 20, follow: 10, share: 10, join: 5, subscribe: 5 }),
  gifts: GiftSettingsSchema.default({ streakRatio: 0.5, minCount: 1, maxCount: 5, maxUpdates: 4 }),
});

export const ReplayRequestSchema = z
  .strictObject({
    kind: z.literal('replay'),
    streamId: id.optional(),
    eventType: EventType.optional(),
    from: time.optional(),
    to: time.optional(),
    limit: z.number().int().min(1).max(5000).default(100),
    /** 0 submits as fast as backpressure allows. */
    ratePerSecond: z.number().int().min(0).max(2000).default(0),
    /** Keep the original sourceEventId so the deduplication horizon applies. */
    duplicate: z.boolean().default(true),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, 'from must precede to');

export const SimulationRequestSchema = z.discriminatedUnion('kind', [
  ScenarioRequestSchema,
  LoadRequestSchema,
  ReplayRequestSchema,
]);

export const PreviewRequestSchema = z.strictObject({
  request: SimulationRequestSchema,
  limit: z.number().int().min(1).max(50).default(10),
});

export type ScenarioRequest = z.infer<typeof ScenarioRequestSchema>;
export type LoadRequest = z.infer<typeof LoadRequestSchema>;
export type ReplayRequest = z.infer<typeof ReplayRequestSchema>;
export type SimulationRequest = z.infer<typeof SimulationRequestSchema>;

export const SimulationStateSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);

export type SimulationState = z.infer<typeof SimulationStateSchema>;
