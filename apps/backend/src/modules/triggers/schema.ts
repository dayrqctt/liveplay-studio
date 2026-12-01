import { ActionDefinitionSchema, EventType, eventTypes, type ActionDefinition } from '@liveplay/shared-protocol';
import { z } from 'zod';

const id = z.string().min(1).max(128);
const primitive = z.union([z.string().max(2000), z.number().finite(), z.boolean()]);
export type Condition = { field: string; operator: ConditionOperator; value: string | number | boolean | Array<string | number | boolean> };
export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'greater_than_or_equal'
  | 'less_than'
  | 'less_than_or_equal'
  | 'contains'
  | 'starts_with'
  | 'in';
export type ConditionNode = Condition | { operator: 'and' | 'or'; conditions: ConditionNode[] };
const operators = z.enum([
  'equals', 'not_equals', 'greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal',
  'contains', 'starts_with', 'in',
]);
const condition = z
  .strictObject({ field: z.string().min(1).max(64), operator: operators, value: z.union([primitive, z.array(primitive).min(1).max(32)]) })
  .superRefine((v, ctx) => {
    if (v.operator === 'in' && !Array.isArray(v.value)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'in requires an array' });
    if (v.operator !== 'in' && Array.isArray(v.value)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Only in accepts an array' });
    if (['greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal'].includes(v.operator) && typeof v.value !== 'number')
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Comparison operators require a number' });
    if (['contains', 'starts_with'].includes(v.operator) && typeof v.value !== 'string')
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Text operators require a string' });
  });
const group: z.ZodType<ConditionNode> = z.lazy(() =>
  z.strictObject({ operator: z.enum(['and', 'or']), conditions: z.array(z.union([condition, group])).min(1).max(16) }),
);
export const ConditionNodeSchema: z.ZodType<ConditionNode> = z.union([condition, group]);

export const CooldownSchema = z
  .strictObject({
    globalMs: z.number().int().min(0).max(604800000).optional(),
    perStreamMs: z.number().int().min(0).max(604800000).optional(),
    perUserMs: z.number().int().min(0).max(604800000).optional(),
  })
  .default({});
export const ThresholdSchema = z.strictObject({
  amount: z.number().int().positive().max(1_000_000),
  value: z.enum(['event_count', 'gift_delta', 'gift_finalized_total']),
  scope: z.enum(['global', 'stream', 'user']).default('stream'),
  reset: z.enum(['subtract', 'reset', 'retain']).default('subtract'),
});

const common = {
  name: z.string().min(1).max(128),
  description: z.string().max(2000).default(''),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(-10000).max(10000).default(0),
  eventType: EventType,
  streamId: id.optional(),
  conditions: ConditionNodeSchema.optional(),
  cooldown: CooldownSchema,
  threshold: ThresholdSchema.optional(),
  actions: z.array(ActionDefinitionSchema).min(1).max(16),
};
export const CreateRuleSchema = z.strictObject({ ...common, id: z.uuid().optional() }).superRefine((v, ctx) => validateRule(v.eventType, v.conditions, ctx));
export const UpdateRuleSchema = z.strictObject({
  name: common.name.optional(), description: common.description.optional(), enabled: z.boolean().optional(),
  priority: common.priority.optional(), eventType: common.eventType.optional(), streamId: id.nullable().optional(),
  conditions: ConditionNodeSchema.nullable().optional(), cooldown: CooldownSchema.optional(),
  threshold: ThresholdSchema.nullable().optional(), actions: common.actions.optional(),
}).superRefine((v, ctx) => { if (v.eventType && v.conditions) validateRule(v.eventType, v.conditions, ctx); });

export type TriggerRuleInput = z.infer<typeof CreateRuleSchema>;
export type TriggerRuleUpdate = z.infer<typeof UpdateRuleSchema>;
export type TriggerRule = Omit<TriggerRuleInput, 'id'> & { id: string; revision: number; createdAt: string; updatedAt: string; archivedAt: string | null };

const allowed: Record<(typeof eventTypes)[number], ReadonlySet<string>> = {
  gift: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType', 'payload.mode', 'payload.giftId', 'payload.streakId', 'payload.count', 'payload.final', 'gift.delta', 'gift.total', 'gift.finalized']),
  like: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType', 'payload.count']),
  comment: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType', 'payload.text']),
  follow: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType']),
  share: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType']),
  join: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType']),
  subscribe: new Set(['source', 'streamId', 'sourceEventId', 'userId', 'eventType']),
  'stream.start': new Set(['source', 'streamId', 'sourceEventId', 'eventType']),
  'stream.end': new Set(['source', 'streamId', 'sourceEventId', 'eventType']),
};
function validateRule(eventType: z.infer<typeof EventType>, root: ConditionNode | undefined, ctx: z.RefinementCtx) {
  if (!root) return;
  const walk = (node: ConditionNode, depth: number) => {
    if (depth > 4) { ctx.addIssue({ code: 'custom', path: ['conditions'], message: 'Condition nesting is limited to four levels' }); return; }
    if ('conditions' in node) node.conditions.forEach((child) => walk(child, depth + 1));
    else if (!allowed[eventType].has(node.field)) ctx.addIssue({ code: 'custom', path: ['conditions'], message: `Field ${node.field} is not allowed for ${eventType}` });
  };
  walk(root, 1);
}

export function assertRuleFields(rule: Pick<TriggerRuleInput, 'eventType' | 'conditions'>): void {
  const probe = CreateRuleSchema.safeParse({
    name: 'probe',
    eventType: rule.eventType,
    ...(rule.conditions ? { conditions: rule.conditions } : {}),
    actions: [{ actionType: 'play_sound', parameters: { soundId: 'probe' } }],
  });
  if (!probe.success) throw new Error('Invalid stored trigger rule');
}
export type { ActionDefinition };
