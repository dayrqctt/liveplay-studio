import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { NormalizedEvent, MonitorNotice } from '@liveplay/shared-protocol';
import type { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import { EventBus, type GiftResult } from './bus.js';
import { normalize, IngestError, type SourceAdapter } from './normalize.js';
import { giftResult } from './streak.js';

const day = 86400000;
type Job = {
  seq: number;
  envelope: string;
  id: string;
  source: string;
  stream: string;
  attempts: number;
};
export interface HistoryFilter {
  limit: number;
  before?: number | undefined;
  streamId?: string | undefined;
  eventType?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}
export class EventEngine {
  readonly bus: EventBus;
  private active = new Set<string>();
  private scheduled = false;
  private closing = false;
  private timer: NodeJS.Timeout;
  private lastCleanup = 0;
  private counts = {
    received: 0,
    accepted: 0,
    rejected: 0,
    duplicates: 0,
    processed: 0,
    failed: 0,
    retries: 0,
    latencySumMs: 0,
    maxLatencyMs: 0,
  };
  constructor(
    private db: DatabaseSync,
    private config: AppConfig,
    private report: () => void,
    private beforeProcess?: (event: NormalizedEvent) => Promise<void>,
    private trigger?: {
      consume: (event: NormalizedEvent, gift?: GiftResult, finalizationOnly?: boolean) => Array<z.infer<typeof MonitorNotice>>;
      close: () => Promise<void>;
    },
  ) {
    this.bus = new EventBus(report);
    this.timer = setInterval(
      () => {
        try {
          this.maintain();
          this.schedule();
        } catch {
          report();
        }
      },
      Math.min(1000, config.STREAK_TIMEOUT_MS),
    ).unref();
    this.schedule();
  }
  setTrigger(trigger: {
    consume: (event: NormalizedEvent, gift?: GiftResult, finalizationOnly?: boolean) => Array<z.infer<typeof MonitorNotice>>;
    close: () => Promise<void>;
  }) {
    this.trigger = trigger;
  }
  private tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private count(sql: string) {
    return Number(this.db.prepare(sql).get()?.['n']);
  }
  queue() {
    return {
      depth: this.count("SELECT count(*) n FROM events WHERE status='pending'"),
      active: this.active.size,
      capacity: this.config.QUEUE_CAPACITY,
      workers: this.config.QUEUE_WORKERS,
    };
  }
  stats() {
    return {
      ...this.counts,
      meanLatencyMs: this.counts.processed ? this.counts.latencySumMs / this.counts.processed : 0,
      queue: this.queue(),
      activeStreaks: this.count('SELECT count(*) n FROM gift_streaks WHERE closed=0'),
    };
  }
  private notifyQueue() {
    this.bus.publish({ protocolVersion: '1.0.0', type: 'queue.status', depth: this.queue().depth });
  }
  ingest(raw: unknown, adapter?: SourceAdapter) {
    this.counts.received++;
    try {
      if (this.closing) throw new IngestError('closing', 503);
      const e = normalize(raw, this.config.EVENT_MAX_BYTES, adapter);
      const result = this.tx(() => {
        if (e.sourceEventId) {
          const args = [e.source, e.streamId, e.sourceEventId];
          const key = this.db
            .prepare(
              'SELECT id,expires FROM event_keys WHERE source=? AND stream=? AND external_id=?',
            )
            .get(...args);
          if (key && Number(key['expires']) > Date.now())
            return { eventId: String(key['id']), duplicate: true };
          this.db
            .prepare('INSERT OR REPLACE INTO event_keys VALUES(?,?,?,?,?)')
            .run(...args, e.eventId, Date.now() + day * this.config.DEDUP_RETENTION_DAYS);
        }
        if (this.queue().depth >= this.config.QUEUE_CAPACITY) throw new IngestError('full', 503);
        // Presentation fields are transient. Keep only identity needed to associate a streak.
        const stored = { ...e };
        delete stored.avatarUrl;
        delete stored.username;
        delete stored.displayName;
        if (e.eventType !== 'gift' || e.payload.mode !== 'streak') delete stored.userId;
        this.db
          .prepare(
            'INSERT INTO events(id,source,stream,kind,received,envelope) VALUES(?,?,?,?,?,?)',
          )
          .run(e.eventId, e.source, e.streamId, e.eventType, e.receivedAt, JSON.stringify(stored));
        return { eventId: e.eventId, duplicate: false };
      });
      if (result.duplicate) this.counts.duplicates++;
      else {
        this.counts.accepted++;
        this.bus.publish({ type: 'event.accepted', protocolVersion: '1.0.0', eventId: e.eventId });
        this.notifyQueue();
        this.schedule();
      }
      return result;
    } catch (error) {
      if (error instanceof IngestError) this.reject(error.reason);
      throw error;
    }
  }
  reject(reason: IngestError['reason'], beforeIngest = false) {
    if (beforeIngest) this.counts.received++;
    this.counts.rejected++;
    this.bus.publish({ type: 'event.rejected', protocolVersion: '1.0.0', reason });
  }
  private schedule() {
    if (this.scheduled || this.closing) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      if (!this.closing) {
        try {
          this.dispatch();
        } catch {
          this.report();
        }
      }
    });
  }
  private dispatch() {
    const rows = this.db
      .prepare(
        "SELECT e.seq,e.id,e.source,e.stream,e.attempts,e.envelope FROM events e WHERE e.status='pending' AND NOT EXISTS (SELECT 1 FROM events older WHERE older.source=e.source AND older.stream=e.stream AND older.status='pending' AND older.seq<e.seq) ORDER BY e.seq LIMIT ?",
      )
      .all(this.config.QUEUE_WORKERS) as Job[];
    for (const row of rows) {
      if (this.active.size >= this.config.QUEUE_WORKERS) break;
      const key = JSON.stringify([row.source, row.stream]);
      if (this.active.has(key)) continue;
      this.active.add(key);
      void this.process(row).then(
        () => {
          this.active.delete(key);
          this.schedule();
        },
        () => {
          this.active.delete(key);
          this.report();
        },
      );
    }
  }
  private async process(row: Job) {
    // Yield before starting the next worker so dispatch can reserve its partition.
    await Promise.resolve();
    let e: NormalizedEvent;
    let gift: GiftResult | undefined;
    try {
      e = JSON.parse(row.envelope) as NormalizedEvent;
      await this.beforeProcess?.(e);
      const outcome = this.tx(() => {
        this.expirePartition(e);
        const result = e.eventType === 'gift' ? giftResult(this.db, this.config, e) : undefined;
        const notices = this.trigger?.consume(e, result) ?? [];
        this.db
          .prepare(
            "UPDATE events SET status='processed',attempts=attempts+1,failure=NULL,result=? WHERE seq=?",
          )
          .run(result ? JSON.stringify(result) : null, row.seq);
        return { result, notices };
      });
      gift = outcome.result;
      for (const notice of outcome.notices) this.bus.publish(notice);
    } catch (error) {
      const failed = row.attempts + 1 >= 3;
      const reason =
        error instanceof Error && error.message === 'STREAK_CAPACITY'
          ? 'STREAK_CAPACITY'
          : 'PROCESSING_ERROR';
      this.db
        .prepare('UPDATE events SET attempts=attempts+1,status=?,failure=? WHERE seq=?')
        .run(failed ? 'failed' : 'pending', reason, row.seq);
      if (failed) {
        this.counts.failed++;
        this.bus.publish({ type: 'event.failed', protocolVersion: '1.0.0', eventId: row.id });
      } else this.counts.retries++;
      this.notifyQueue();
      return;
    }
    this.flushFinals();
    this.counts.processed++;
    const latency = Math.max(0, Date.now() - Date.parse(e.receivedAt));
    this.counts.latencySumMs += latency;
    this.counts.maxLatencyMs = Math.max(this.counts.maxLatencyMs, latency);
    this.bus.publish({ type: 'normalized', event: e, ...(gift ? { gift } : {}) });
    if (gift?.finalized && gift.reason)
      this.bus.publish({
        type: 'gift.finalized',
        eventId: e.eventId,
        total: gift.total,
        reason: gift.reason,
      });
    this.bus.publish({ type: 'event.processed', protocolVersion: '1.0.0', eventId: e.eventId });
    this.notifyQueue();
  }
  private expirePartition(e: NormalizedEvent) {
    this.db
      .prepare(
        'UPDATE gift_streaks SET closed=2 WHERE closed=0 AND source=? AND stream=? AND deadline<=?',
      )
      .run(e.source, e.streamId, Date.parse(e.receivedAt));
  }
  private flushFinals() {
    if (!this.db.prepare('SELECT 1 FROM gift_streaks WHERE closed=2 LIMIT 1').get()) return;
    const rows = this.tx(() => {
      const expired = this.db
        .prepare('SELECT key,last_id,total FROM gift_streaks WHERE closed=2 LIMIT 128')
        .all();
      const notices: Array<{ eventId: string; notices: Array<z.infer<typeof MonitorNotice>> }> = [];
      for (const r of expired) {
        this.db
          .prepare(
            "UPDATE events SET result=json_set(result,'$.finalized',json('true'),'$.reason','timeout') WHERE id=?",
          )
          .run(r['last_id']!);
        this.db.prepare('UPDATE gift_streaks SET closed=1 WHERE key=?').run(r['key']!);
        const row = this.db.prepare('SELECT envelope FROM events WHERE id=?').get(r['last_id']!);
        if (row) {
          const event = JSON.parse(String(row['envelope'])) as NormalizedEvent;
          notices.push({
            eventId: event.eventId,
            notices: this.trigger?.consume(
              event,
              { delta: 0, total: Number(r['total']), finalized: true, reason: 'timeout' },
              true,
            ) ?? [],
          });
        }
      }
      return { expired, notices };
    });
    for (const item of rows.notices) for (const notice of item.notices) this.bus.publish(notice);
    for (const r of rows.expired)
      this.bus.publish({
        type: 'gift.finalized',
        eventId: String(r['last_id']),
        total: Number(r['total']),
        reason: 'timeout',
      });
  }
  maintain(now = Date.now()) {
    this.db
      .prepare(
        "UPDATE gift_streaks SET closed=2 WHERE key IN (SELECT key FROM gift_streaks s WHERE closed=0 AND deadline<=? AND NOT EXISTS (SELECT 1 FROM events e WHERE e.source=s.source AND e.stream=s.stream AND e.status='pending' AND e.received<=strftime('%Y-%m-%dT%H:%M:%fZ',s.deadline/1000.0,'unixepoch')) LIMIT 128)",
      )
      .run(now);
    this.flushFinals();
    if (now - this.lastCleanup < 1000) return;
    this.lastCleanup = now;
    this.tx(() => {
      this.db
        .prepare(
          "DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE status!='pending' AND received<? AND id NOT IN (SELECT last_id FROM gift_streaks WHERE closed!=1) LIMIT 512)",
        )
        .run(new Date(now - day * this.config.EVENT_RETENTION_DAYS).toISOString());
      this.db
        .prepare(
          'DELETE FROM event_keys WHERE (source,stream,external_id) IN (SELECT source,stream,external_id FROM event_keys WHERE expires<=? LIMIT 512)',
        )
        .run(now);
      this.db
        .prepare(
          'DELETE FROM gift_streaks WHERE key IN (SELECT key FROM gift_streaks WHERE closed=1 AND deadline<? LIMIT 512)',
        )
        .run(now - day * this.config.DEDUP_RETENTION_DAYS);
    });
  }
  private view(row: Record<string, unknown>) {
    return {
      event: JSON.parse(String(row['envelope'])) as NormalizedEvent,
      status: row['status'],
      attempts: row['attempts'],
      failure: row['failure'],
      gift: row['result'] ? (JSON.parse(String(row['result'])) as GiftResult) : null,
    };
  }
  get(id: string) {
    const row = this.db.prepare('SELECT * FROM events WHERE id=?').get(id);
    return row ? this.view(row) : undefined;
  }
  history(f: HistoryFilter) {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    for (const [clause, value] of [
      ['seq<?', f.before],
      ['stream=?', f.streamId],
      ['kind=?', f.eventType],
      ['received>=?', f.from],
      ['received<=?', f.to],
    ] as const) {
      if (value !== undefined) {
        clauses.push(clause);
        params.push(value);
      }
    }
    const rows = this.db
      .prepare(
        'SELECT * FROM events ' +
          (clauses.length ? 'WHERE ' + clauses.join(' AND ') : '') +
          ' ORDER BY seq DESC LIMIT ?',
      )
      .all(...params, f.limit + 1);
    const page = rows.slice(0, f.limit);
    return {
      items: page.map((r) => this.view(r)),
      nextBefore: rows.length > f.limit ? Number(page.at(-1)?.['seq']) : null,
    };
  }
  async close() {
    this.closing = true;
    clearInterval(this.timer);
    while (this.active.size) await new Promise((r) => setTimeout(r, 2));
    await this.trigger?.close();
    this.bus.close();
  }
}
