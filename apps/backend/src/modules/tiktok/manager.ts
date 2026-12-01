import { setTimeout as sleep } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ConnectorErrorCode,
  ConnectorCounters,
  ConnectorState,
  SourceEventSchema,
} from '@liveplay/shared-protocol';
import type { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import type { EventEngine } from '../events/engine.js';
import { IngestError } from '../events/normalize.js';
import {
  ConnectorFailure,
  roomIdPattern,
  type ConnectorFactory,
  type LiveConnector,
  type SourceMessage,
} from './connector.js';
import { mapTikTokEvent, observedStart } from './mapper.js';
import { reconnectDelay } from './reconnect.js';
import { ConnectionRepository, type TikTokConnection } from './repository.js';

type Event = z.infer<typeof SourceEventSchema>;
interface Buffered {
  event: Event;
  expires: number;
}
const counters = () =>
  ({
    received: 0,
    mapped: 0,
    accepted: 0,
    duplicates: 0,
    rejected: 0,
    dropped: 0,
    unsupported: 0,
  }) satisfies ConnectorCounters;

interface Runtime {
  row: TikTokConnection;
  abort: AbortController;
  queue: Buffered[];
  peak: number;
  counts: ConnectorCounters;
  task: Promise<void>;
  drain?: NodeJS.Timeout;
  openRoom?: string;
  notice?: NodeJS.Timeout;
}

export class ConnectionConflict extends Error {}

export class TikTokConnectionManager {
  private readonly repo: ConnectionRepository;
  private readonly running = new Map<string, Runtime>();
  private readonly lastMetrics = new Map<string, ReturnType<TikTokConnectionManager['snapshot']>>();
  private closing = false;

  constructor(
    db: DatabaseSync,
    private readonly config: AppConfig,
    private readonly engine: EventEngine,
    private readonly factory: ConnectorFactory,
    private readonly random = Math.random,
  ) {
    this.repo = new ConnectionRepository(db);
  }

  list() {
    return this.repo.list();
  }
  get(id: string) {
    return this.repo.get(id);
  }

  create(username: string) {
    const rows = this.list();
    if (rows.some((row) => row.username === username))
      throw new ConnectionConflict('Username already registered');
    if (rows.length >= this.config.TIKTOK_MAX_CONNECTIONS)
      throw new ConnectionConflict('Connection limit reached');
    return this.repo.create(username);
  }

  remove(id: string) {
    if (this.running.has(id))
      throw new ConnectionConflict('Disconnect before removing the connection');
    if (!this.get(id)) return false;
    this.repo.remove(id);
    this.lastMetrics.delete(id);
    return true;
  }

  connect(id: string) {
    const row = this.get(id);
    if (!row) return undefined;
    if (!this.config.TIKTOK_ENABLED || this.closing)
      throw new ConnectionConflict('TikTok connections are disabled or closing');
    if (this.running.has(id)) throw new ConnectionConflict('Connection is already active');
    if (this.running.size >= this.config.TIKTOK_MAX_CONNECTIONS)
      throw new ConnectionConflict('Connection limit reached');
    const runtime: Runtime = {
      row,
      abort: new AbortController(),
      queue: [],
      peak: 0,
      counts: counters(),
      task: Promise.resolve(),
    };
    this.running.set(id, runtime);
    this.lastMetrics.delete(id);
    row.reconnectAttempts = 0;
    row.lastError = null;
    row.streamState = 'unknown';
    this.transition(runtime, 'connecting');
    runtime.task = Promise.resolve()
      .then(() => this.run(runtime))
      .finally(() => {
        this.finish(runtime);
      });
    return { ...row };
  }

  async disconnect(id: string) {
    const runtime = this.running.get(id);
    if (runtime) await this.stop(runtime);
    return this.get(id);
  }

  async close() {
    this.closing = true;
    await Promise.all([...this.running.values()].map((runtime) => this.stop(runtime)));
  }

  metrics(id: string) {
    const runtime = this.running.get(id);
    if (runtime) return this.snapshot(runtime);
    return this.lastMetrics.get(id) ?? (this.get(id) ? this.snapshot() : undefined);
  }

  private snapshot(runtime?: Runtime) {
    return {
      counters: runtime ? { ...runtime.counts } : counters(),
      queueDepth: runtime?.queue.length ?? 0,
      peakQueueDepth: runtime?.peak ?? 0,
    };
  }

  private transition(runtime: Runtime, state: ConnectorState) {
    const { row } = runtime;
    row.state = state;
    this.repo.save(row);
    this.engine.bus.publish({
      protocolVersion: '1.0.0',
      type: 'connector.state',
      connectionId: row.id,
      state,
      streamState: row.streamState,
      reconnectAttempts: row.reconnectAttempts,
      ...(row.roomId ? { streamId: row.roomId } : {}),
    });
  }

  private error(runtime: Runtime, code: ConnectorErrorCode) {
    this.engine.bus.publish({
      protocolVersion: '1.0.0',
      type: 'connector.error',
      connectionId: runtime.row.id,
      code,
    });
  }

  private publishMetrics(runtime: Runtime) {
    delete runtime.notice;
    const { counters, queueDepth } = this.snapshot(runtime);
    this.engine.bus.publish({
      protocolVersion: '1.0.0',
      type: 'connector.metrics',
      connectionId: runtime.row.id,
      counters,
      queueDepth,
    });
  }

  private scheduleMetrics(runtime: Runtime) {
    runtime.notice ??= setTimeout(() => this.publishMetrics(runtime), 1000);
    runtime.notice.unref();
  }

  private async stop(runtime: Runtime) {
    if (!runtime.abort.signal.aborted) {
      runtime.row.streamState = 'unknown';
      this.transition(runtime, 'stopping');
      runtime.abort.abort();
    }
    await runtime.task;
  }

  private finish(runtime: Runtime) {
    clearTimeout(runtime.notice);
    clearTimeout(runtime.drain);
    runtime.counts.dropped += runtime.queue.length;
    runtime.queue.length = 0;
    if (runtime.abort.signal.aborted) this.transition(runtime, 'stopped');
    this.lastMetrics.set(runtime.row.id, this.snapshot(runtime));
    this.running.delete(runtime.row.id);
    this.publishMetrics(runtime);
  }

  private async run(runtime: Runtime) {
    const signal = runtime.abort.signal;
    try {
      while (!signal.aborted) {
        const failure = await this.attempt(runtime);
        if (signal.aborted) return;
        runtime.row.lastError = failure.code;
        if (runtime.row.streamState === 'live') runtime.row.streamState = 'unknown';
        this.error(runtime, failure.code);
        const retry = runtime.row.reconnectAttempts + 1;
        const delay = reconnectDelay(failure, retry, this.config.TIKTOK_RETRY_BASE_MS, this.random);
        if (
          delay === undefined ||
          delay > 2_147_483_647 ||
          retry > this.config.TIKTOK_MAX_RETRIES
        ) {
          this.transition(runtime, failure.code === 'offline' ? 'offline' : 'failed');
          // Settle bounded work from the last socket before releasing its connection slot.
          while (runtime.queue.length && !signal.aborted) await sleep(25, undefined, { signal });
          return;
        }
        runtime.row.reconnectAttempts = retry;
        this.transition(runtime, 'reconnecting');
        await sleep(delay, undefined, { signal });
        this.transition(runtime, 'connecting');
      }
    } catch {
      if (!signal.aborted) {
        runtime.row.lastError = 'internal';
        runtime.row.streamState = 'unknown';
        this.transition(runtime, 'failed');
        this.error(runtime, 'internal');
      }
    }
  }

  private async attempt(runtime: Runtime): Promise<ConnectorFailure> {
    const signal = runtime.abort.signal;
    let connector: LiveConnector | undefined;
    let resolve!: (failure: ConnectorFailure) => void;
    const closed = new Promise<ConnectorFailure>((done) => {
      resolve = done;
    });
    const canceled = () => resolve(new ConnectorFailure('internal'));
    signal.addEventListener('abort', canceled, { once: true });
    let live = false;
    let ended = false;
    let interrupted = false;
    try {
      connector = this.factory();
      const roomId = await connector.open(
        runtime.row.username,
        {
          event: (message) => {
            if (signal.aborted || interrupted) return;
            if (live && !ended) ended = this.receive(runtime, message);
            else if (!live) {
              runtime.counts.received++;
              runtime.counts.dropped++;
              this.scheduleMetrics(runtime);
            }
          },
          closed: (failure) => {
            interrupted = true;
            resolve(failure);
          },
          warning: (code) => this.error(runtime, code),
        },
        signal,
      );
      if (!roomIdPattern.test(roomId)) return new ConnectorFailure('unsupported_response');
      if (signal.aborted || interrupted) return await closed;
      if (
        [...this.running.values()].some((other) => other !== runtime && other.openRoom === roomId)
      ) {
        return new ConnectorFailure('duplicate_room');
      }
      runtime.openRoom = roomId;
      runtime.row.roomId = roomId;
      runtime.row.streamState = 'live';
      runtime.row.lastError = null;
      this.transition(runtime, 'connected');
      live = true;
      runtime.counts.received++;
      this.enqueue(runtime, observedStart(roomId));
      return await closed;
    } catch (cause) {
      return cause instanceof ConnectorFailure ? cause : new ConnectorFailure('internal');
    } finally {
      interrupted = true;
      signal.removeEventListener('abort', canceled);
      try {
        await connector?.close();
      } catch {
        this.error(runtime, 'internal');
      } finally {
        delete runtime.openRoom;
      }
    }
  }

  private receive(runtime: Runtime, message: SourceMessage): boolean {
    runtime.counts.received++;
    this.scheduleMetrics(runtime);
    const mapped = mapTikTokEvent(message, runtime.row.roomId!);
    if ('reason' in mapped) {
      if (mapped.reason === 'unsupported_event') runtime.counts.unsupported++;
      else runtime.counts.rejected++;
      return false;
    }
    this.enqueue(runtime, mapped.event);
    if (mapped.event.eventType !== 'stream.end') return false;
    runtime.row.streamState = 'ended';
    this.transition(runtime, runtime.row.state);
    return true;
  }

  private enqueue(runtime: Runtime, event: Event) {
    runtime.counts.mapped++;
    this.scheduleMetrics(runtime);
    if (runtime.queue.length >= this.config.TIKTOK_QUEUE_CAPACITY) {
      runtime.counts.dropped++;
      return;
    }
    runtime.queue.push({ event, expires: performance.now() + this.config.TIKTOK_QUEUE_WAIT_MS });
    runtime.peak = Math.max(runtime.peak, runtime.queue.length);
    runtime.drain ??= setTimeout(() => this.drain(runtime), 0);
  }

  private drain(runtime: Runtime) {
    delete runtime.drain;
    if (runtime.abort.signal.aborted) return;
    for (let index = 0; index < 16; index++) {
      const next = runtime.queue[0];
      if (!next) return;
      if (performance.now() >= next.expires) {
        runtime.queue.shift();
        runtime.counts.dropped++;
        this.scheduleMetrics(runtime);
        continue;
      }
      try {
        const outcome = this.engine.ingest(next.event);
        runtime.counts[outcome.duplicate ? 'duplicates' : 'accepted']++;
      } catch (cause) {
        if (cause instanceof IngestError && cause.reason === 'full') {
          runtime.drain = setTimeout(() => this.drain(runtime), 25);
          return;
        }
        runtime.counts.rejected++;
        if (!(cause instanceof IngestError)) this.error(runtime, 'internal');
      }
      runtime.queue.shift();
      this.scheduleMetrics(runtime);
    }
    if (runtime.queue.length) runtime.drain = setTimeout(() => this.drain(runtime), 0);
  }
}
