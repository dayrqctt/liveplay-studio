import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { ActionCommandSchema, type ActionCommand } from '@liveplay/shared-protocol';
import type { AppConfig } from '../../config/env.js';
import type { GiftResult } from '../events/bus.js';
import type { NormalizedEvent } from '@liveplay/shared-protocol';
import { matchesCondition } from './conditions.js';
import { MockGameAdapter, PermanentActionError, type ActionDispatcher } from './adapter.js';
import { RuleRepository } from './repository.js';
import { assertRuleFields, type TriggerRule } from './schema.js';

type Notice =
  | { protocolVersion: '1.0.0'; type: 'trigger.matched'; eventId: string; ruleId: string; ruleRevision: number }
  | { protocolVersion: '1.0.0'; type: 'trigger.skipped'; eventId: string; ruleId: string; ruleRevision: number; reason: 'condition' | 'cooldown' | 'threshold' }
  | { protocolVersion: '1.0.0'; type: 'action.queued'; actionId: string; eventId: string; ruleId: string }
  | { protocolVersion: '1.0.0'; type: 'action.delivered'; actionId: string }
  | { protocolVersion: '1.0.0'; type: 'action.failed'; actionId: string; terminal?: boolean };
type OutboxRow = Record<string, unknown>;
export interface ActionHistoryFilter { limit: number; before?: string; status?: 'pending' | 'processing' | 'delivered' | 'failed'; eventId?: string; }

export class TriggerEngine {
  readonly rules: RuleRepository;
  private closing = false;
  private running = false;
  private timer: NodeJS.Timeout;
  private counts = { evaluated: 0, matched: 0, skipped: 0, queued: 0, delivered: 0, failed: 0, retried: 0, duplicates: 0 };
  constructor(private db: DatabaseSync, private config: AppConfig, private publish: (notice: Notice) => void, private dispatcher: ActionDispatcher = new MockGameAdapter()) {
    this.rules = new RuleRepository(db);
    // A process can die after external execution but before acknowledgment. Return those claims to pending;
    // adapters must honor idempotencyKey for at-least-once delivery.
    this.db.prepare("UPDATE action_outbox SET status='pending',next_attempt_at=? WHERE status='processing'").run(Date.now());
    this.timer = setInterval(() => void this.dispatch(), 25).unref();
    void this.dispatch();
  }
  private tx<T>(fn: () => T): T { this.db.exec('BEGIN IMMEDIATE'); try { const result = fn(); this.db.exec('COMMIT'); return result; } catch (error) { this.db.exec('ROLLBACK'); throw error; } }
  private cooldownActive(rule: TriggerRule, event: NormalizedEvent, now: number): boolean {
    const probes: Array<[string, string, number | undefined]> = [['global', '*', rule.cooldown.globalMs], ['stream', event.streamId, rule.cooldown.perStreamMs]];
    if (event.userId) probes.push(['user', event.userId, rule.cooldown.perUserMs]);
    return probes.some(([kind, key, duration]) => duration && Number(this.db.prepare('SELECT until_ms FROM trigger_cooldowns WHERE rule_id=? AND scope_kind=? AND scope_key=?').get(rule.id, kind, key)?.['until_ms'] ?? 0) > now);
  }
  private setCooldowns(rule: TriggerRule, event: NormalizedEvent, now: number): void {
    const values: Array<[string, string, number | undefined]> = [['global', '*', rule.cooldown.globalMs], ['stream', event.streamId, rule.cooldown.perStreamMs]];
    if (event.userId) values.push(['user', event.userId, rule.cooldown.perUserMs]);
    for (const [kind, key, duration] of values) if (duration) this.db.prepare('INSERT INTO trigger_cooldowns(rule_id,scope_kind,scope_key,until_ms) VALUES(?,?,?,?) ON CONFLICT(rule_id,scope_kind,scope_key) DO UPDATE SET until_ms=excluded.until_ms').run(rule.id, kind, key, now + duration);
  }
  private thresholdCrossings(rule: TriggerRule, event: NormalizedEvent, gift?: GiftResult): number {
    const threshold = rule.threshold; if (!threshold) return 1;
    const amount = threshold.value === 'gift_delta' ? gift?.delta : threshold.value === 'gift_finalized_total' ? (gift?.finalized ? gift.total : 0) : Number((event.payload as { count?: number }).count ?? 1);
    if (!amount || amount < 0 || (threshold.value === 'gift_finalized_total' && !gift?.finalized)) return 0;
    const key = threshold.scope === 'global' ? '*' : threshold.scope === 'stream' ? event.streamId : event.userId;
    if (!key) return 0;
    const old = Number(this.db.prepare('SELECT value FROM trigger_counters WHERE rule_id=? AND scope_key=?').get(rule.id, key)?.['value'] ?? 0);
    const total = old + amount; const crossings = Math.floor(total / threshold.amount);
    const next = crossings === 0 ? total : threshold.reset === 'subtract' ? total % threshold.amount : threshold.reset === 'reset' ? 0 : total;
    this.db.prepare('INSERT INTO trigger_counters(rule_id,scope_key,value,updated_at) VALUES(?,?,?,?) ON CONFLICT(rule_id,scope_key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(rule.id, key, next, new Date().toISOString());
    return crossings;
  }
  /** Called inside the Event Engine transaction. It performs no async work or publication. */
  consume(event: NormalizedEvent, gift?: GiftResult, finalizationOnly = false): Notice[] {
    const phase = finalizationOnly ? 'finalized' : 'event';
    if (this.db.prepare('SELECT 1 FROM trigger_event_consumption WHERE event_id=? AND phase=?').get(event.eventId, phase)) { this.counts.duplicates++; return []; }
    const notices: Notice[] = []; const now = Date.now();
    for (const rule of this.rules.matching(event.eventType, event.streamId)) {
      if (finalizationOnly && rule.threshold?.value !== 'gift_finalized_total') continue;
      this.counts.evaluated++; assertRuleFields(rule);
      if (!matchesCondition(rule.conditions, event, gift)) { this.counts.skipped++; notices.push({ protocolVersion: '1.0.0', type: 'trigger.skipped', eventId: event.eventId, ruleId: rule.id, ruleRevision: rule.revision, reason: 'condition' }); continue; }
      if (this.cooldownActive(rule, event, now)) { this.counts.skipped++; notices.push({ protocolVersion: '1.0.0', type: 'trigger.skipped', eventId: event.eventId, ruleId: rule.id, ruleRevision: rule.revision, reason: 'cooldown' }); continue; }
      const crossings = this.thresholdCrossings(rule, event, gift);
      if (!crossings) { this.counts.skipped++; notices.push({ protocolVersion: '1.0.0', type: 'trigger.skipped', eventId: event.eventId, ruleId: rule.id, ruleRevision: rule.revision, reason: 'threshold' }); continue; }
      this.setCooldowns(rule, event, now); this.counts.matched++; notices.push({ protocolVersion: '1.0.0', type: 'trigger.matched', eventId: event.eventId, ruleId: rule.id, ruleRevision: rule.revision });
      for (let crossing = 0; crossing < crossings; crossing++) for (const [index, action] of rule.actions.entries()) {
        const id = crypto.randomUUID(); const command: ActionCommand = ActionCommandSchema.parse({ protocolVersion: '1.0.0', actionId: id, idempotencyKey: `${event.eventId}:${rule.id}:${rule.revision}:${crossing}:${index}`, eventId: event.eventId, ruleId: rule.id, ruleRevision: rule.revision, streamId: event.streamId, actionType: action.actionType, parameters: action.parameters, ...(action.gameId ? { gameId: action.gameId } : {}), ...(action.playerId ? { playerId: action.playerId } : {}), createdAt: new Date().toISOString() });
        const result = this.db.prepare('INSERT OR IGNORE INTO action_outbox(id,idempotency_key,event_id,rule_id,rule_revision,stream_id,action_type,parameters,target_game_id,target_player_id,created_at,next_attempt_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(command.actionId, command.idempotencyKey, command.eventId, command.ruleId, command.ruleRevision, command.streamId, command.actionType, JSON.stringify(command.parameters), command.gameId ?? null, command.playerId ?? null, command.createdAt, now);
        if (result.changes) { this.counts.queued++; notices.push({ protocolVersion: '1.0.0', type: 'action.queued', actionId: id, eventId: event.eventId, ruleId: rule.id }); }
      }
    }
    this.db.prepare('INSERT INTO trigger_event_consumption(event_id,phase,consumed_at) VALUES(?,?,?)').run(event.eventId, phase, new Date().toISOString());
    return notices;
  }
  dryRun(event: NormalizedEvent, gift?: GiftResult) {
    return this.rules.matching(event.eventType, event.streamId).map((rule) => ({ ruleId: rule.id, ruleRevision: rule.revision, matched: matchesCondition(rule.conditions, event, gift), actions: rule.actions }));
  }
  private command(row: OutboxRow): ActionCommand { return ActionCommandSchema.parse({ protocolVersion: '1.0.0', actionId: row['id'], idempotencyKey: row['idempotency_key'], eventId: row['event_id'], ruleId: row['rule_id'], ruleRevision: Number(row['rule_revision']), streamId: row['stream_id'], actionType: row['action_type'], parameters: JSON.parse(String(row['parameters'])), ...(row['target_game_id'] ? { gameId: row['target_game_id'] } : {}), ...(row['target_player_id'] ? { playerId: row['target_player_id'] } : {}), createdAt: row['created_at'] }); }
  private async dispatch(): Promise<void> {
    if (this.closing || this.running) return; this.running = true;
    try { for (let i = 0; i < 16 && !this.closing; i++) { const row = this.tx(() => { const candidate = this.db.prepare("SELECT * FROM action_outbox WHERE status='pending' AND next_attempt_at<=? ORDER BY created_at LIMIT 1").get(Date.now()) as OutboxRow | undefined; if (!candidate) return undefined; this.db.prepare("UPDATE action_outbox SET status='processing',attempts=attempts+1 WHERE id=? AND status='pending'").run(String(candidate['id'])); return candidate; }); if (!row) break; await this.deliver(row); } } finally { this.running = false; }
  }
  private async deliver(row: OutboxRow): Promise<void> {
    const actionId = String(row['id']);
    try { await this.dispatcher.deliver(this.command(row)); this.tx(() => this.db.prepare("UPDATE action_outbox SET status='delivered',delivered_at=?,last_error=NULL WHERE id=? AND status='processing'").run(new Date().toISOString(), actionId)); this.counts.delivered++; this.publish({ protocolVersion: '1.0.0', type: 'action.delivered', actionId }); }
    catch (error) { const attempts = Number(row['attempts']) + 1; const terminal = error instanceof PermanentActionError || attempts >= 3; const message = error instanceof Error ? error.message.slice(0, 160) : 'adapter failure'; this.tx(() => this.db.prepare('UPDATE action_outbox SET status=?,next_attempt_at=?,last_error=? WHERE id=?').run(terminal ? 'failed' : 'pending', Date.now() + Math.min(1000 * 2 ** attempts, 30000), message, actionId)); if (terminal) this.counts.failed++; else this.counts.retried++; this.publish({ protocolVersion: '1.0.0', type: 'action.failed', actionId, ...(terminal ? { terminal: true } : {}) }); }
  }
  private view(row: OutboxRow) { return { action: this.command(row), status: row['status'], attempts: Number(row['attempts']), lastError: row['last_error'], deliveredAt: row['delivered_at'] }; }
  actions(filter: ActionHistoryFilter) { const where: string[] = []; const params: SQLInputValue[] = []; if (filter.before) { where.push('created_at<?'); params.push(filter.before); } if (filter.status) { where.push('status=?'); params.push(filter.status); } if (filter.eventId) { where.push('event_id=?'); params.push(filter.eventId); } const rows = this.db.prepare(`SELECT * FROM action_outbox${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`).all(...params, filter.limit + 1); const page = rows.slice(0, filter.limit); return { items: page.map((row) => this.view(row)), nextBefore: rows.length > filter.limit ? String(page.at(-1)?.['created_at']) : null }; }
  action(id: string) { const row = this.db.prepare('SELECT * FROM action_outbox WHERE id=?').get(id); return row ? this.view(row) : undefined; }
  retry(id: string): boolean { const changed = this.db.prepare("UPDATE action_outbox SET status='pending',attempts=0,next_attempt_at=?,last_error=NULL WHERE id=? AND status='failed'").run(Date.now(), id).changes > 0; if (changed) void this.dispatch(); return changed; }
  stats() { return { ...this.counts, outbox: { pending: Number(this.db.prepare("SELECT count(*) n FROM action_outbox WHERE status='pending'").get()?.['n']), processing: Number(this.db.prepare("SELECT count(*) n FROM action_outbox WHERE status='processing'").get()?.['n']), failed: Number(this.db.prepare("SELECT count(*) n FROM action_outbox WHERE status='failed'").get()?.['n']) } }; }
  async close() { this.closing = true; clearInterval(this.timer); while (this.running) await new Promise((resolve) => setTimeout(resolve, 2)); }
}
