import type { DatabaseSync } from 'node:sqlite';
import {
  CommandEnvelopeSchema, type CommandAcknowledgment, type CommandEnvelope,
  validateCapabilityPayload, type ActionCommand,
} from '@liveplay/shared-protocol';
import type { AppConfig } from '../../config/env.js';
import { GameRepository } from '../games/repository.js';
import { PermanentActionError, TemporaryActionError, type ActionDispatcher } from '../triggers/adapter.js';

type Row = Record<string, unknown>;
type Waiting = { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
export interface GameCommandTransport { send(sessionId: string, command: CommandEnvelope): boolean; }

/**
 * Durable routing adapter for the existing action outbox.  It never creates a
 * second command queue: action_outbox owns payload and command_deliveries only
 * records routing/acknowledgement state.
 */
export class CommandBus implements ActionDispatcher {
  private transport?: GameCommandTransport;
  private waiting = new Map<string, Waiting>();
  private counters = { acknowledgements: 0, failed: 0, retries: 0, expired: 0, latencyTotalMs: 0, acceptedCount: 0, acceptedTotalMs: 0, reconnects: 0 };
  constructor(private readonly db: DatabaseSync, private readonly games: GameRepository, private readonly config: AppConfig) {}
  setTransport(transport: GameCommandTransport): void { this.transport = transport; }
  noteReconnect(): void { this.counters.reconnects++; }
  async deliver(action: ActionCommand): Promise<void> {
    if (!action.gameId) throw new PermanentActionError('Command Bus requires a targeted game');
    const capability = this.games.getCapability(action.gameId, action.actionType);
    if (!capability || !validateCapabilityPayload(capability, action.parameters)) throw new PermanentActionError('Game capability or payload is invalid');
    const existing = this.db.prepare('SELECT * FROM command_deliveries WHERE command_id=?').get(action.actionId) as Row | undefined;
    if (existing?.['status'] === 'completed') return;
    if (existing && Number(existing['expires_at']) <= Date.now()) {
      this.update(action.actionId, 'expired', 'Command expired'); this.counters.expired++; throw new PermanentActionError('Command expired');
    }
    const session = existing ? this.games.getSession(String(existing['session_id'])) : this.games.getSessionForRouting(action.gameId, action.streamId, action.actionType);
    if (!session || session.state !== 'active' || session.gameId !== action.gameId) throw new TemporaryActionError('No active authorized game session');
    if (action.playerId) {
      const player = this.db.prepare("SELECT 1 FROM game_session_players WHERE session_id=? AND player_id=? AND state='joined'").get(session.id, action.playerId);
      if (!player) throw new PermanentActionError('Target player is not joined to the session');
    }
    const expiresAt = existing ? Number(existing['expires_at']) : Date.now() + this.config.GAME_COMMAND_TTL_MS;
    if (!existing) this.db.prepare('INSERT INTO command_deliveries(command_id,game_id,session_id,player_id,status,attempts,next_attempt_at,expires_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(action.actionId, action.gameId, session.id, action.playerId ?? null, 'pending', 0, Date.now(), expiresAt, new Date().toISOString());
    const command = CommandEnvelopeSchema.parse({ protocolVersion: '1.0.0', commandId: action.actionId, idempotencyKey: action.idempotencyKey, sessionId: session.id, gameId: action.gameId, ...(action.playerId ? { playerId: action.playerId } : {}), action: action.actionType, payload: action.parameters, issuedAt: action.createdAt, expiresAt: new Date(expiresAt).toISOString() });
    if (!this.transport?.send(session.id, command)) {
      this.update(action.actionId, 'pending', 'Game client offline');
      throw new TemporaryActionError('Game client offline');
    }
    this.db.prepare("UPDATE command_deliveries SET status='dispatched',attempts=attempts+1,dispatched_at=?,updated_at=?,last_error=NULL WHERE command_id=?").run(new Date().toISOString(), new Date().toISOString(), action.actionId);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(action.actionId); this.update(action.actionId, 'pending', 'Execution acknowledgement timeout'); this.counters.retries++;
        reject(new TemporaryActionError('Execution acknowledgement timeout'));
      }, this.config.GAME_ACK_TIMEOUT_MS).unref();
      this.waiting.set(action.actionId, { resolve, reject, timer });
    });
  }
  acknowledge(sessionId: string, ack: CommandAcknowledgment): void {
    const row = this.db.prepare('SELECT * FROM command_deliveries WHERE command_id=?').get(ack.commandId) as Row | undefined;
    if (!row || String(row['session_id']) !== sessionId) return;
    if (Number(row['expires_at']) <= Date.now()) { this.update(ack.commandId, 'expired', 'Command expired'); return; }
    if (row['status'] === 'completed' || row['status'] === 'failed' || row['status'] === 'expired') return;
    const waiting = this.waiting.get(ack.commandId);
    if (ack.status === 'accepted') {
      if (row['status'] === 'accepted') return;
      this.update(ack.commandId, 'accepted'); this.counters.acceptedCount++;
      this.counters.acceptedTotalMs += Math.max(0, Date.now() - new Date(String(row['dispatched_at'] ?? new Date().toISOString())).getTime());
      return;
    }
    if (ack.status === 'completed') {
      const at = new Date().toISOString(); this.db.prepare("UPDATE command_deliveries SET status='completed',completed_at=?,updated_at=?,last_error=NULL WHERE command_id=? AND status!='completed'").run(at, at, ack.commandId);
      this.counters.acknowledgements++; this.counters.latencyTotalMs += Math.max(0, Date.now() - new Date(String(row['dispatched_at'] ?? at)).getTime());
      if (waiting) { clearTimeout(waiting.timer); this.waiting.delete(ack.commandId); waiting.resolve(); }
      return;
    }
    this.update(ack.commandId, 'failed', ack.message ?? 'Game execution failed'); this.counters.failed++;
    if (waiting) { clearTimeout(waiting.timer); this.waiting.delete(ack.commandId); waiting.reject(new PermanentActionError(ack.message ?? 'Game execution failed')); }
  }
  private update(commandId: string, status: 'pending' | 'accepted' | 'failed' | 'expired', error?: string): void {
    this.db.prepare('UPDATE command_deliveries SET status=?,last_error=?,next_attempt_at=?,updated_at=? WHERE command_id=?').run(status, error ?? null, Date.now(), new Date().toISOString(), commandId);
  }
  deliveries(limit: number, status?: string) {
    const rows = status ? this.db.prepare('SELECT d.*,a.idempotency_key,a.stream_id,a.action_type FROM command_deliveries d JOIN action_outbox a ON a.id=d.command_id WHERE d.status=? ORDER BY d.updated_at DESC LIMIT ?').all(status, limit) : this.db.prepare('SELECT d.*,a.idempotency_key,a.stream_id,a.action_type FROM command_deliveries d JOIN action_outbox a ON a.id=d.command_id ORDER BY d.updated_at DESC LIMIT ?').all(limit);
    return { items: rows.map((row) => ({ commandId: row['command_id'], gameId: row['game_id'], sessionId: row['session_id'], status: row['status'], attempts: Number(row['attempts']), expiresAt: new Date(Number(row['expires_at'])).toISOString(), lastError: row['last_error'], acknowledgedAt: row['completed_at'], actionType: row['action_type'] })) };
  }
  metrics(connectedClients: number) {
    const pending = Number(this.db.prepare("SELECT count(*) AS n FROM command_deliveries WHERE status IN ('pending','dispatched','accepted')").get()?.['n'] ?? 0);
    return { connectedGameClients: connectedClients, pendingCommands: pending, successfulAcknowledgements: this.counters.acknowledgements, failedDeliveries: this.counters.failed, retries: this.counters.retries, expired: this.counters.expired, reconnectEvents: this.counters.reconnects, averageDeliveryLatencyMs: this.counters.acceptedCount ? this.counters.acceptedTotalMs / this.counters.acceptedCount : 0, averageAcknowledgementLatencyMs: this.counters.acknowledgements ? this.counters.latencyTotalMs / this.counters.acknowledgements : 0 };
  }
}

/** Retains the Phase 3 mock path for legacy, non-targeted rules. */
export class RoutedActionDispatcher implements ActionDispatcher {
  constructor(private readonly bus: CommandBus, private readonly fallback: ActionDispatcher) {}
  deliver(command: ActionCommand): Promise<void> { return command.gameId ? this.bus.deliver(command) : this.fallback.deliver(command); }
}
