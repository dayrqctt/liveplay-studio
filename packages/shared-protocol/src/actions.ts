import { z } from 'zod';

/** Versioned, declarative command delivered to a game adapter. */
export const ActionType = z.enum([
  'spawn_entity',
  'modify_health',
  'add_score',
  'apply_effect',
  'play_sound',
  'show_overlay',
  'custom_game_event',
]);

const id = z.string().min(1).max(128);
const parameters = z.record(z.string().min(1).max(64), z.unknown()).superRefine((value, ctx) => {
  if (Object.keys(value).length > 32)
    ctx.addIssue({ code: 'custom', message: 'At most 32 action parameters are allowed' });
});

export const ActionCommandSchema = z
  .object({
    protocolVersion: z.literal('1.0.0'),
    actionId: z.uuid(),
    idempotencyKey: z.string().min(1).max(512),
    eventId: z.uuid(),
    ruleId: z.uuid(),
    ruleRevision: z.number().int().positive(),
    streamId: id,
    actionType: ActionType,
    parameters,
    gameId: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).optional(),
    playerId: id.optional(),
    createdAt: z.iso.datetime(),
  })
  .strict();

export const ActionDefinitionSchema = z
  .object({
    actionType: ActionType,
    parameters,
    /** Optional to retain Phase 3 mock-adapter compatibility. */
    gameId: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).optional(),
    playerId: id.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const p = value.parameters as Record<string, unknown>;
    const string = (name: string) => {
      if (typeof p[name] !== 'string' || !(p[name] as string).length)
        ctx.addIssue({ code: 'custom', path: ['parameters', name], message: 'A non-empty string is required' });
    };
    const number = (name: string) => {
      if (!Number.isInteger(p[name]) || Math.abs(Number(p[name])) > 1_000_000)
        ctx.addIssue({ code: 'custom', path: ['parameters', name], message: 'An integer is required' });
    };
    switch (value.actionType) {
      case 'spawn_entity': string('entityType'); break;
      case 'modify_health': number('amount'); break;
      case 'add_score': number('amount'); break;
      case 'apply_effect': string('effect'); break;
      case 'play_sound': string('soundId'); break;
      case 'show_overlay': string('templateId'); break;
      case 'custom_game_event': string('name'); break;
    }
  });

export type ActionType = z.infer<typeof ActionType>;
export type ActionCommand = z.infer<typeof ActionCommandSchema>;
export type ActionDefinition = z.infer<typeof ActionDefinitionSchema>;
