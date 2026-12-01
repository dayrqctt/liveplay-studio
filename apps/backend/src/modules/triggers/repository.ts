import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { TriggerRule, TriggerRuleInput, TriggerRuleUpdate } from './schema.js';

type Stored = Record<string, unknown>;
export class RuleRepository {
  constructor(private db: DatabaseSync) {}
  private map(row: Stored): TriggerRule {
    return {
      id: String(row['id']), name: String(row['name']), description: String(row['description']), enabled: Boolean(row['enabled']),
      priority: Number(row['priority']), eventType: row['event_type'] as TriggerRule['eventType'], streamId: row['stream_id'] ? String(row['stream_id']) : undefined,
      conditions: row['conditions'] ? JSON.parse(String(row['conditions'])) : undefined,
      cooldown: JSON.parse(String(row['cooldown'])), threshold: row['threshold_config'] ? JSON.parse(String(row['threshold_config'])) : undefined,
      actions: JSON.parse(String(row['actions'])), revision: Number(row['revision']), createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at']), archivedAt: row['archived_at'] ? String(row['archived_at']) : null,
    } as TriggerRule;
  }
  create(input: TriggerRuleInput): TriggerRule {
    const now = new Date().toISOString(), id = input.id ?? crypto.randomUUID();
    this.db.prepare('INSERT INTO trigger_rules(id,name,description,enabled,priority,event_type,stream_id,conditions,cooldown,threshold_config,actions,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id, input.name, input.description ?? '', Number(input.enabled ?? true), input.priority ?? 0, input.eventType, input.streamId ?? null,
      input.conditions ? JSON.stringify(input.conditions) : null, JSON.stringify(input.cooldown ?? {}), input.threshold ? JSON.stringify(input.threshold) : null,
      JSON.stringify(input.actions), 1, now, now,
    );
    return this.get(id)!;
  }
  get(id: string, includeArchived = false): TriggerRule | undefined {
    const row = this.db.prepare('SELECT * FROM trigger_rules WHERE id=?' + (includeArchived ? '' : ' AND archived_at IS NULL')).get(id);
    return row ? this.map(row) : undefined;
  }
  list(limit: number, before?: string): { items: TriggerRule[]; nextBefore: string | null } {
    const where = ['archived_at IS NULL']; const params: SQLInputValue[] = [];
    if (before) { where.push('created_at<?'); params.push(before); }
    const rows = this.db.prepare(`SELECT * FROM trigger_rules WHERE ${where.join(' AND ')} ORDER BY priority DESC, created_at DESC LIMIT ?`).all(...params, limit + 1);
    const page = rows.slice(0, limit).map((row) => this.map(row));
    return { items: page, nextBefore: rows.length > limit ? page.at(-1)?.createdAt ?? null : null };
  }
  matching(eventType: string, streamId: string): TriggerRule[] {
    return this.db.prepare("SELECT * FROM trigger_rules WHERE archived_at IS NULL AND enabled=1 AND event_type=? AND (stream_id IS NULL OR stream_id=?) ORDER BY priority DESC, created_at ASC").all(eventType, streamId).map((row) => this.map(row));
  }
  update(id: string, patch: TriggerRuleUpdate): TriggerRule | undefined {
    const current = this.get(id); if (!current) return undefined;
    const next: TriggerRule = {
      ...current,
      name: patch.name ?? current.name,
      description: patch.description ?? current.description,
      enabled: patch.enabled ?? current.enabled,
      priority: patch.priority ?? current.priority,
      eventType: patch.eventType ?? current.eventType,
      streamId: patch.streamId === null ? undefined : (patch.streamId ?? current.streamId),
      conditions: patch.conditions === null ? undefined : (patch.conditions ?? current.conditions),
      cooldown: patch.cooldown ?? current.cooldown,
      threshold: patch.threshold === null ? undefined : (patch.threshold ?? current.threshold),
      actions: patch.actions ?? current.actions,
    };
    const now = new Date().toISOString();
    this.db.prepare('UPDATE trigger_rules SET name=?,description=?,enabled=?,priority=?,event_type=?,stream_id=?,conditions=?,cooldown=?,threshold_config=?,actions=?,revision=revision+1,updated_at=? WHERE id=?').run(
      next.name, next.description, Number(next.enabled), next.priority, next.eventType, next.streamId ?? null,
      next.conditions ? JSON.stringify(next.conditions) : null, JSON.stringify(next.cooldown), next.threshold ? JSON.stringify(next.threshold) : null,
      JSON.stringify(next.actions), now, id,
    );
    return this.get(id);
  }
  archive(id: string): boolean {
    return this.db.prepare('UPDATE trigger_rules SET archived_at=?,enabled=0,updated_at=? WHERE id=? AND archived_at IS NULL').run(new Date().toISOString(), new Date().toISOString(), id).changes > 0;
  }
}
