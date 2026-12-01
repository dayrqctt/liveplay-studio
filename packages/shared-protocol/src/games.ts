import { z } from 'zod';
import { ActionType } from './actions.js';

export const GameIdSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
export const GameVersionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/).max(64);
export const GAME_PROTOCOL_VERSION = '1.0.0' as const;
const text = z.string().trim().min(1).max(256);
const simpleValue = z.union([z.string().max(1024), z.number().finite(), z.boolean(), z.null()]);
export const GameSettingsSchema = z.record(z.string().min(1).max(64), simpleValue).superRefine((value, ctx) => {
  if (Object.keys(value).length > 32) ctx.addIssue({ code: 'custom', message: 'At most 32 settings are allowed' });
});

/** A bounded declaration, deliberately not an executable JSON Schema. */
export const CapabilityParameterSchema = z
  .object({
    type: z.enum(['string', 'integer', 'number', 'boolean']),
    required: z.boolean().default(false),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    enum: z.array(z.string().min(1).max(128)).max(32).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.min !== undefined && value.max !== undefined && value.min > value.max)
      ctx.addIssue({ code: 'custom', message: 'min must not exceed max' });
    if (value.enum && value.type !== 'string')
      ctx.addIssue({ code: 'custom', message: 'enum is only supported for string parameters' });
  });

export const GameCapabilitySchema = z
  .object({
    actionType: ActionType,
    parameters: z.record(z.string().min(1).max(64), CapabilityParameterSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (Object.keys(value.parameters).length > 32)
      ctx.addIssue({ code: 'custom', message: 'At most 32 capability parameters are allowed' });
  });

export const GameSchema = z.object({
  id: GameIdSchema,
  name: text,
  description: z.string().max(2000).default(''),
  version: GameVersionSchema,
  protocolVersion: z.literal(GAME_PROTOCOL_VERSION).default(GAME_PROTOCOL_VERSION),
  enabled: z.boolean().default(true),
  configuration: GameSettingsSchema.default({}),
}).strict();
export const GameUpdateSchema = GameSchema.omit({ id: true, protocolVersion: true }).partial().strict();

export const GameSessionStateSchema = z.enum(['created', 'active', 'recovering', 'stopped']);
export const GameSessionSchema = z.object({
  id: z.uuid().optional(),
  gameId: GameIdSchema,
  streamId: z.string().min(1).max(128),
  configuration: GameSettingsSchema.default({}),
  metadata: GameSettingsSchema.default({}),
}).strict();
export const SessionRecoverySchema = z.object({ metadata: GameSettingsSchema.default({}) }).strict();

export const PlayerStateSchema = z.enum(['joined', 'left']);
export const SessionPlayerSchema = z.object({
  playerId: z.string().min(1).max(128),
  state: PlayerStateSchema.default('joined'),
  metadata: GameSettingsSchema.default({}),
}).strict();

export type Game = z.infer<typeof GameSchema> & { createdAt: string; updatedAt: string };
export type GameCapability = z.infer<typeof GameCapabilitySchema> & { gameId: string; createdAt: string; updatedAt: string };
export type GameSession = z.infer<typeof GameSessionSchema> & { id: string; state: z.infer<typeof GameSessionStateSchema>; createdAt: string; updatedAt: string; startedAt: string | null; stoppedAt: string | null; recoveredAt: string | null };
export type SessionPlayer = z.infer<typeof SessionPlayerSchema> & { sessionId: string; joinedAt: string; leftAt: string | null; updatedAt: string };

/** Validates a payload against a stored bounded capability declaration. */
export function validateCapabilityPayload(capability: z.infer<typeof GameCapabilitySchema>, payload: unknown): boolean {
  const parsed = z.record(z.string(), z.unknown()).safeParse(payload);
  if (!parsed.success) return false;
  const values = parsed.data;
  if (Object.keys(values).some((key) => !(key in capability.parameters))) return false;
  return Object.entries(capability.parameters).every(([key, definition]) => {
    const value = values[key];
    if (value === undefined) return !definition.required;
    if (definition.type === 'string') return typeof value === 'string' &&
      (definition.enum === undefined || definition.enum.includes(value));
    if (definition.type === 'integer') return typeof value === 'number' && Number.isInteger(value) &&
      (definition.min === undefined || value >= definition.min) && (definition.max === undefined || value <= definition.max);
    if (definition.type === 'number') return typeof value === 'number' && Number.isFinite(value) &&
      (definition.min === undefined || value >= definition.min) && (definition.max === undefined || value <= definition.max);
    return typeof value === 'boolean';
  });
}

/** Contract for Phase 5 routing; this phase does not dispatch commands. */
export interface GameIntegrationCatalog {
  getSessionForRouting(gameId: string, streamId: string, actionType: z.infer<typeof ActionType>): GameSession | undefined;
}
