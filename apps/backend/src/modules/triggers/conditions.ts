import type { NormalizedEvent } from '@liveplay/shared-protocol';
import type { GiftResult } from '../events/bus.js';
import type { ConditionNode } from './schema.js';

function field(value: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((current, part) =>
    current && typeof current === 'object' && part in current ? (current as Record<string, unknown>)[part] : undefined, value);
}
export function matchesCondition(root: ConditionNode | undefined, event: NormalizedEvent, gift?: GiftResult): boolean {
  if (!root) return true;
  const document = { ...event, ...(gift ? { gift } : {}) } as Record<string, unknown>;
  const walk = (node: ConditionNode): boolean => {
    if ('conditions' in node) return node.operator === 'and' ? node.conditions.every(walk) : node.conditions.some(walk);
    const actual = field(document, node.field);
    if (actual === undefined || actual === null) return false;
    switch (node.operator) {
      case 'equals': return actual === node.value;
      case 'not_equals': return actual !== node.value;
      case 'greater_than': return typeof actual === 'number' && typeof node.value === 'number' && actual > node.value;
      case 'greater_than_or_equal': return typeof actual === 'number' && typeof node.value === 'number' && actual >= node.value;
      case 'less_than': return typeof actual === 'number' && typeof node.value === 'number' && actual < node.value;
      case 'less_than_or_equal': return typeof actual === 'number' && typeof node.value === 'number' && actual <= node.value;
      case 'contains': return typeof actual === 'string' && actual.includes(String(node.value));
      case 'starts_with': return typeof actual === 'string' && actual.startsWith(String(node.value));
      case 'in': return Array.isArray(node.value) && node.value.includes(actual as never);
    }
  };
  return walk(root);
}
