import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../../config/env.js';
import type { EventEngine } from '../events/engine.js';
import { IngestError } from '../events/normalize.js';
import {
  type LoadRequest,
  type ReplayRequest,
  type ScenarioRequest,
  type SimulationRequest,
  type SimulationState,
} from './schema.js';
import { EventFactory, loadTotal, scenarioEvents } from './generator.js';

export interface SimulationRun {
  id: string;
  kind: 'scenario' | 'load' | 'replay';
  state: SimulationState;
  request: SimulationRequest;
  streams: string[];
  total: number;
  submitted: number;
  accepted: number;
  duplicates: number;
  rejected: number;
  failed: number;
  skipped: number;
  durationMs: number | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export class SimulationConflictError extends Error {}
export class SimulationInputError extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(1, ms)));

/**
 * Orchestrates bounded synthetic load through the real in-process ingestion path. It never
 * bypasses validation, deduplication, admission or the queue: simulated work is ordinary work.
 */
export class SimulatorRunner {
  private active: { id: string; cancelled: boolean } | null = null;
  private closing = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly config: AppConfig,
    private readonly engine: EventEngine,
  ) {}

  private inscription(run: SimulationRun): void {
    this.db
      .prepare(
        `INSERT INTO simulation_runs (id,kind,state,request,seed,source,streams,total,submitted,accepted,duplicates,rejected,failed,skipped,duration_ms,error,created_at,started_at,finished_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        run.id,
        run.kind,
        run.state,
        JSON.stringify(run.request),
        'seed' in run.request ? run.request.seed : null,
        run.request.kind === 'replay' ? 'replay' : 'simulator',
        JSON.stringify(run.streams),
        run.total,
        run.submitted,
        run.accepted,
        run.duplicates,
        run.rejected,
        run.failed,
        run.skipped,
        run.durationMs,
        run.error,
        run.createdAt,
        run.startedAt,
        run.finishedAt,
      );
  }

  private update(run: SimulationRun): void {
    this.db
      .prepare(
        `UPDATE simulation_runs SET state=?,submitted=?,accepted=?,duplicates=?,rejected=?,failed=?,skipped=?,duration_ms=?,error=?,started_at=?,finished_at=? WHERE id=?`,
      )
      .run(
        run.state,
        run.submitted,
        run.accepted,
        run.duplicates,
        run.rejected,
        run.failed,
        run.skipped,
        run.durationMs,
        run.error,
        run.startedAt,
        run.finishedAt,
        run.id,
      );
  }

  private view(row: Record<string, unknown>): SimulationRun {
    return {
      id: String(row['id']),
      kind: row['kind'] as SimulationRun['kind'],
      state: row['state'] as SimulationState,
      request: JSON.parse(String(row['request'])) as SimulationRequest,
      streams: JSON.parse(String(row['streams'])) as string[],
      total: Number(row['total']),
      submitted: Number(row['submitted']),
      accepted: Number(row['accepted']),
      duplicates: Number(row['duplicates']),
      rejected: Number(row['rejected']),
      failed: Number(row['failed']),
      skipped: Number(row['skipped']),
      durationMs: row['duration_ms'] === null ? null : Number(row['duration_ms']),
      error: row['error'] === null ? null : String(row['error']),
      createdAt: String(row['created_at']),
      startedAt: row['started_at'] === null ? null : String(row['started_at']),
      finishedAt: row['finished_at'] === null ? null : String(row['finished_at']),
    };
  }

  get running(): boolean {
    return this.active !== null;
  }

  /** Bounded preview of what a scenario would submit. Sends nothing. */
  preview(request: SimulationRequest, limit: number) {
    if (request.kind === 'scenario') {
      const events = scenarioEvents(request);
      const sample = events.slice(0, limit).map((item) => item.input);
      return { kind: request.kind, total: events.length, sample, truncated: events.length > sample.length };
    }
    if (request.kind === 'load') {
      const factory = new EventFactory(request.seed, 'preview', request.mix, request.gifts);
      const sample = Array.from({ length: limit }, (_, index) =>
        factory.create(request.streams[index % request.streams.length]!, request.users),
      ).map((item) => item.input);
      return { kind: request.kind, total: loadTotal(request), sample, truncated: loadTotal(request) > sample.length };
    }
    const total = Math.min(limit, this.replayTotal(request));
    const rows = this.replaySources(request, limit);
    return { kind: request.kind, total: this.replayTotal(request), sample: rows, truncated: total > rows.length };
  }

  private replayWhere(request: ReplayRequest) {
    const clauses: string[] = ["status!='pending'"];
    const params: Array<string | number> = [];
    if (request.streamId) {
      clauses.push('stream=?');
      params.push(request.streamId);
    }
    if (request.eventType) {
      clauses.push('kind=?');
      params.push(request.eventType);
    }
    if (request.from) {
      clauses.push('received>=?');
      params.push(request.from);
    }
    if (request.to) {
      clauses.push('received<=?');
      params.push(request.to);
    }
    return { where: clauses.join(' AND '), params };
  }

  private replaySources(request: ReplayRequest, limit: number) {
    const { where, params } = this.replayWhere(request);
    const rows = this.db
      .prepare(`SELECT envelope FROM events WHERE ${where} ORDER BY seq ASC LIMIT ?`)
      .all(...params, limit)
      .map((row) => this.replayInput(String(row['envelope']), request.duplicate));
    return rows;
  }

  private replayTotal(request: ReplayRequest): number {
    const { where, params } = this.replayWhere(request);
    return Number(this.db.prepare(`SELECT count(*) AS n FROM events WHERE ${where}`).get(...params)?.['n'] ?? 0);
  }

  /** Strips server stamps so the engine re-admits the original source event. */
  private replayInput(envelope: string, duplicate: boolean): Record<string, unknown> {
    const stored = JSON.parse(envelope) as Record<string, unknown>;
    delete stored['eventId'];
    delete stored['receivedAt'];
    delete stored['schemaVersion'];
    if (!duplicate) delete stored['sourceEventId'];
    return stored;
  }

  start(request: SimulationRequest): SimulationRun {
    if (this.closing) throw new SimulationConflictError('Simulator is shutting down');
    if (this.active) throw new SimulationConflictError('Another simulation is already running');
    const total =
      request.kind === 'scenario'
        ? request.streams.reduce((sum, stream) => sum + stream.events, 0)
        : request.kind === 'load'
          ? loadTotal(request)
          : Math.min(request.limit, this.replayTotal(request));
    if (total > this.config.SIMULATOR_MAX_EVENTS)
      throw new SimulationInputError(
        `A run is limited to ${this.config.SIMULATOR_MAX_EVENTS} events`,
      );
    if (request.kind === 'load' && request.ratePerSecond > this.config.SIMULATOR_MAX_RATE)
      throw new SimulationInputError(
        `The rate is limited to ${this.config.SIMULATOR_MAX_RATE} events per second`,
      );
    if (total === 0) throw new SimulationInputError('The request selects no events');
    const run: SimulationRun = {
      id: crypto.randomUUID(),
      kind: request.kind,
      state: 'running',
      request,
      streams:
        request.kind === 'scenario'
          ? request.streams.map((stream) => stream.streamId)
          : request.kind === 'load'
            ? request.streams
            : request.streamId
              ? [request.streamId]
              : [],
      total,
      submitted: 0,
      accepted: 0,
      duplicates: 0,
      rejected: 0,
      failed: 0,
      skipped: 0,
      durationMs: null,
      error: null,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.inscription(run);
    const control = { id: run.id, cancelled: false };
    this.active = control;
    void this.execute(run, control).finally(() => {
      if (this.active?.id === run.id) this.active = null;
    });
    return run;
  }

  /** Waits for queue headroom so bounded simulations never overflow admission. */
  private async headroom(control: { cancelled: boolean }): Promise<boolean> {
    let waited = 0;
    while (
      !control.cancelled &&
      !this.closing &&
      this.engine.queue().depth >= this.engine.queue().capacity
    ) {
      if (waited >= 60_000) return false;
      await sleep(5);
      waited += 5;
    }
    return !control.cancelled && !this.closing;
  }

  private submit(run: SimulationRun, input: Record<string, unknown>, control: { cancelled: boolean }): boolean {
    if (control.cancelled || this.closing) {
      run.skipped += 1;
      return false;
    }
    run.submitted += 1;
    try {
      const result = this.engine.ingest(input);
      if (result.duplicate) run.duplicates += 1;
      else run.accepted += 1;
      return true;
    } catch (error) {
      if (error instanceof IngestError && error.reason === 'closing') {
        run.skipped += 1;
        return false;
      }
      run.rejected += 1;
      if (error instanceof IngestError) return true;
      run.failed += 1;
      return true;
    }
  }

  private async execute(run: SimulationRun, control: { id: string; cancelled: boolean }): Promise<void> {
    const started = Date.now();
    const checkpoint = () => {
      run.durationMs = Date.now() - started;
      this.update(run);
    };
    try {
      if (run.request.kind === 'scenario') {
        const events = scenarioEvents(run.request);
        for (const item of events) {
          if (!(await this.headroom(control))) break;
          this.submit(run, item.input, control);
          if (run.submitted % 25 === 0) checkpoint();
          if (run.submitted % 5 === 0) await sleep(1);
        }
      } else if (run.request.kind === 'load') {
        const request = run.request;
        const factory = new EventFactory(request.seed, `sim-load-${request.seed}`, request.mix, request.gifts);
        const total = loadTotal(request);
        let previous: Record<string, unknown> | null = null;
        for (let index = 0; index < total; index++) {
          if (!(await this.headroom(control))) break;
          const due = started + (index * 1000) / request.ratePerSecond;
          const wait = due - Date.now();
          if (wait > 0) await sleep(wait);
          const duplicate =
            request.duplicateEvery > 0 && previous !== null && (index + 1) % request.duplicateEvery === 0;
          const generated = factory.create(
            request.streams[index % request.streams.length]!,
            request.users,
          ).input;
          this.submit(run, duplicate ? previous! : generated, control);
          previous = generated;
          if (run.submitted % 25 === 0) checkpoint();
        }
      } else {
        const request = run.request;
        const sources = this.replaySources(request, run.total);
        const interval = request.ratePerSecond > 0 ? 1000 / request.ratePerSecond : 0;
        for (const [index, input] of sources.entries()) {
          if (!(await this.headroom(control))) break;
          if (interval > 0) {
            const due = started + index * interval;
            const wait = due - Date.now();
            if (wait > 0) await sleep(wait);
          }
          this.submit(run, input, control);
          if (run.submitted % 25 === 0) checkpoint();
          if (interval === 0 && run.submitted % 5 === 0) await sleep(1);
        }
      }
      run.state = control.cancelled ? 'cancelled' : 'completed';
      if (!control.cancelled && run.submitted > 0 && run.rejected === run.submitted) {
        run.state = 'failed';
        run.error = 'Every submission was rejected; inspect queue capacity and validation';
      }
    } catch (error) {
      run.state = 'failed';
      run.error = error instanceof Error ? error.message.slice(0, 160) : 'simulation failure';
    } finally {
      run.durationMs = Date.now() - started;
      run.finishedAt = new Date().toISOString();
      this.update(run);
    }
  }

  /** Cancels the active run, or a queued one. Returns the current view. */
  cancel(id: string): SimulationRun | undefined {
    if (this.active?.id === id) this.active.cancelled = true;
    const row = this.db.prepare('SELECT * FROM simulation_runs WHERE id=?').get(id);
    return row ? this.view(row) : undefined;
  }

  status(id: string): SimulationRun | undefined {
    const row = this.db.prepare('SELECT * FROM simulation_runs WHERE id=?').get(id);
    return row ? this.view(row) : undefined;
  }

  list(limit: number, before?: string) {
    const rows = (
      before
        ? this.db
            .prepare('SELECT * FROM simulation_runs WHERE created_at<? ORDER BY created_at DESC LIMIT ?')
            .all(before, limit + 1)
        : this.db
            .prepare('SELECT * FROM simulation_runs ORDER BY created_at DESC LIMIT ?')
            .all(limit + 1)
    ).map((row) => this.view(row));
    const page = rows.slice(0, limit);
    return {
      items: page,
      nextBefore: rows.length > limit ? page.at(-1)?.createdAt ?? null : null,
      running: this.active?.id ?? null,
    };
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.active) this.active.cancelled = true;
    while (this.active) await sleep(2);
    // A crash or shutdown cannot leave a running row behind; mark it interrupted.
    this.db
      .prepare(
        "UPDATE simulation_runs SET state='failed',error='interrupted by shutdown',finished_at=? WHERE state IN ('queued','running')",
      )
      .run(new Date().toISOString());
  }
}

export type { ScenarioRequest, LoadRequest, ReplayRequest };
