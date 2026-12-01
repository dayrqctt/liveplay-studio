import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { loadConfig } from '../src/config/env.js';
import { openDatabase } from '../src/database/database.js';
import { serverMetadata } from '../src/database/schema.js';
import { EventEngine } from '../src/modules/events/engine.js';
import { normalize } from '../src/modules/events/normalize.js';
import { buildApp } from '../src/app.js';
import {
  NormalizedEventSchema,
  MonitorNotice,
  type NormalizedEvent,
} from '@liveplay/shared-protocol';
const clean: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (clean.length) await clean.pop()!();
});
const cfg = (extra: NodeJS.ProcessEnv = {}) =>
  loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', LOG_LEVEL: 'silent', ...extra });
async function engine(extra: NodeJS.ProcessEnv = {}, work?: (e: NormalizedEvent) => Promise<void>) {
  const c = cfg(extra),
    d = await openDatabase(c.DATABASE_PATH),
    report = vi.fn(),
    e = new EventEngine(d.client, c, report, work);
  clean.push(async () => {
    await e.close();
    d.close();
  });
  return { e, d, report };
}
const base = { source: 'mock', streamId: 'live' };
const like = { ...base, eventType: 'like', payload: { count: 1 } };
const streak = (count: number, final = false, userId = 'a') => ({
  ...base,
  userId,
  eventType: 'gift',
  payload: { mode: 'streak', streakId: 'combo', giftId: 'rose', count, final },
});
const idle = async (e: EventEngine) =>
  vi.waitFor(() => expect(e.queue().depth).toBe(0), { interval: 5 });
it.each([
  ['gift', { mode: 'single', giftId: 'x', count: 2 }],
  ['like', { count: 1 }],
  ['comment', { text: 'ok' }],
  ...['follow', 'share', 'join', 'subscribe', 'stream.start', 'stream.end'].map((t) => [t, {}]),
])('normalizes %s with mock adapter', (eventType, payload) => {
  const e = normalize({ data: { ...base, eventType, payload } }, 4096, {
    adapt: (input) => (input as { data: unknown }).data,
  });
  expect(NormalizedEventSchema.parse(e)).toEqual(e);
  expect(e.occurredAt).toBeUndefined();
});
it('rejects forged timestamps, invalid streaks, unknown fields, oversize and cyclic input', () => {
  for (const x of [
    { ...like, receivedAt: 'x' },
    { ...streak(1), userId: undefined },
    { ...like, payload: { count: -1 } },
    { ...like, metadata: { token: 'x' } },
  ])
    expect(() => normalize(x, 1024)).toThrow('invalid');
  expect(() => normalize({ ...like, foo: 'x'.repeat(500) }, 256)).toThrow('oversize');
  const x: unknown[] = [];
  x.push(x);
  expect(() => normalize(x, 1024)).toThrow('invalid');
});
it('atomically deduplicates stable IDs, preserves anonymous repeats and independent streams', async () => {
  const { e } = await engine();
  const puts = await Promise.all(
    Array.from({ length: 20 }, async () => e.ingest({ ...like, sourceEventId: 'same' })),
  );
  expect(new Set(puts.map((v) => v.eventId)).size).toBe(1);
  e.ingest({ ...like, sourceEventId: 'same', streamId: 'other' });
  e.ingest(like);
  e.ingest(like);
  await idle(e);
  expect(e.stats()).toMatchObject({ duplicates: 19, processed: 4 });
});
it('emits incremental gift deltas and a single final per user', async () => {
  const { e } = await engine();
  const ids = [
    streak(2),
    streak(2),
    streak(1),
    streak(3, false, 'b'),
    streak(5, true),
    streak(5, true),
    { ...base, eventType: 'gift', payload: { mode: 'single', giftId: 'rose', count: 4 } },
  ].map((v) => e.ingest(v).eventId);
  await idle(e);
  expect(ids.map((id) => e.get(id)?.gift?.delta)).toEqual([2, 0, 0, 3, 3, 0, 4]);
  expect(ids.map((id) => e.get(id)?.gift?.finalized)).toEqual([
    false,
    false,
    false,
    false,
    true,
    false,
    true,
  ]);
});
it('finalizes idle streaks and suppresses late updates', async () => {
  const { e } = await engine({ STREAK_TIMEOUT_MS: '100' });
  const id = e.ingest(streak(2)).eventId;
  await idle(e);
  await vi.waitFor(() => expect(e.get(id)?.gift?.reason).toBe('timeout'));
  const late = e.ingest(streak(3, true));
  await idle(e);
  expect(e.get(late.eventId)?.gift?.delta).toBe(0);
});
it('bounds pending work, isolates workers, preserves per-stream order during retry', async () => {
  const gate = Promise.withResolvers<void>(),
    order: string[] = [];
  let attempts = 0;
  const { e } = await engine({ QUEUE_CAPACITY: '3', QUEUE_WORKERS: '2' }, async (ev) => {
    if (ev.streamId === 'live' && ++attempts === 1) {
      await gate.promise;
      throw Error('retry');
    }
    order.push(ev.sourceEventId!);
  });
  e.ingest({ ...like, sourceEventId: 'a' });
  e.ingest({ ...like, sourceEventId: 'b' });
  e.ingest({ ...like, streamId: 'other', sourceEventId: 'c' });
  expect(() => e.ingest(streak(2))).toThrow('full');
  await vi.waitFor(() => expect(order).toEqual(['c']));
  gate.resolve();
  await idle(e);
  expect(order).toEqual(['c', 'a', 'b']);
  expect(e.stats().retries).toBe(1);
});
it('persists terminal failures and isolates observer errors and unsubscribe', async () => {
  const { e, report } = await engine({}, async () => {
    throw Error('private info');
  });
  const off = e.bus.subscribe(() => {
    throw Error();
  });
  const id = e.ingest(like).eventId;
  off();
  await idle(e);
  expect(report).toHaveBeenCalled();
  expect(e.get(id)).toMatchObject({ status: 'failed', failure: 'PROCESSING_ERROR', attempts: 3 });
});
it('recovers committed pending work and durable keys after reopening file, expires retained records', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'events-recovery-'));
  clean.push(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'db');
  const d = await openDatabase(path),
    e = new EventEngine(d.client, cfg(), () => {});
  const data = { ...like, sourceEventId: 'x' };
  const { eventId } = e.ingest(data);
  await e.close();
  expect(() => e.ingest(data)).toThrow('closing');
  d.close();
  const { e: next } = await engine({ DATABASE_PATH: path });
  await idle(next);
  expect(next.ingest(data)).toEqual({ eventId, duplicate: true });
  expect(next.get(eventId)?.status).toBe('processed');
  next.maintain(Date.now() + 9 * 86400000);
  expect(next.get(eventId)).toBeUndefined();
  expect(next.ingest(data).duplicate).toBe(false);
});
it('Drizzle get returns one mapped row and undefined for an empty result', async () => {
  const { d } = await engine();
  expect(await d.db.select().from(serverMetadata).get()).toBeUndefined();
  await d.db.insert(serverMetadata).values({ key: 'k', value: 'v', updatedAt: 't' });
  expect(await d.db.select().from(serverMetadata).get()).toEqual({
    key: 'k',
    value: 'v',
    updatedAt: 't',
  });
});
it('serves authenticated APIs and opt-in realtime notices over loopback', async () => {
  const c = cfg({ DOCS_ENABLED: 'true' }),
    app = await buildApp(c);
  clean.push(() => app.close());
  await app.listen({ host: c.HOST, port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw Error();
  const url = 'http://127.0.0.1:' + addr.port;
  const socket = io(url, {
    auth: {
      token: c.API_TOKEN,
      handshake: {
        protocolVersion: '1.0.0',
        client: { clientId: 'monitor', clientName: 'test', clientVersion: '1' },
      },
    },
    reconnection: false,
  });
  clean.push(() => {
    socket.close();
  });
  const seen: string[] = [];
  socket.onAny((name, data) => {
    if (name.startsWith('event.') || name === 'queue.status') {
      MonitorNotice.parse(data);
      seen.push(name);
    }
  });
  await new Promise<void>((ok, fail) => {
    socket.once('connect', ok);
    socket.once('connect_error', fail);
  });
  expect(await socket.timeout(1000).emitWithAck('events:subscribe', {})).toEqual({
    subscribed: false,
  });
  expect(
    await socket.timeout(1000).emitWithAck('events:subscribe', { protocolVersion: '1.0.0' }),
  ).toEqual({ subscribed: true });
  const api = url + '/api/v1/events';
  const headers = { authorization: 'Bearer ' + c.API_TOKEN, 'content-type': 'application/json' };
  const send = (body: unknown) =>
    fetch(api + '/ingest', { method: 'POST', headers, body: JSON.stringify(body) });
  for (const suffix of ['', '/stats', '/queue/status', '/' + crypto.randomUUID()])
    expect((await fetch(api + suffix)).status).toBe(401);
  expect((await fetch(api + '/ingest', { method: 'POST' })).status).toBe(401);
  expect((await send({ ...like, foo: 1 })).status).toBe(400);
  const data = { ...like, sourceEventId: 'a' };
  const accepted = await send(data);
  expect(accepted.status).toBe(202);
  const { eventId } = await accepted.json();
  expect((await send(data)).status).toBe(200);
  await send(like);
  await send({ ...base, eventType: 'follow', payload: {} });
  await idle(app.events);
  expect((await (await fetch(api + '/' + eventId, { headers })).json()).status).toBe('processed');
  const page = await (
    await fetch(api + '?limit=1&eventType=like&streamId=live', { headers })
  ).json();
  expect(page.items).toHaveLength(1);
  expect(
    (await (await fetch(api + '?before=' + page.nextBefore, { headers })).json()).items[0].event
      .eventId,
  ).toBe(eventId);
  expect((await fetch(api + '?limit=999', { headers })).status).toBe(400);
  expect((await (await fetch(api + '?to=2000-01-01T00:00:00Z', { headers })).json()).items).toEqual(
    [],
  );
  expect(await (await fetch(api + '/stats', { headers })).json()).toMatchObject({
    processed: 3,
    duplicates: 1,
  });
  expect(await (await fetch(api + '/queue/status', { headers })).json()).toMatchObject({
    depth: 0,
  });
  await vi.waitFor(() =>
    expect(seen).toEqual(
      expect.arrayContaining([
        'event.accepted',
        'event.rejected',
        'event.processed',
        'queue.status',
      ]),
    ),
  );
  expect((await app.inject('/docs/json')).json().paths['/api/v1/events/ingest']).toBeDefined();
});
it('reports oversize input and durable streak capacity failures on the monitor', async () => {
  const c = cfg({ EVENT_MAX_BYTES: '300', STREAK_CAPACITY: '1' }),
    app = await buildApp(c);
  clean.push(() => app.close());
  await app.listen({ host: c.HOST, port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw Error();
  const socket = io('http://127.0.0.1:' + addr.port, {
    auth: {
      token: c.API_TOKEN,
      handshake: {
        protocolVersion: '1.0.0',
        client: { clientId: 'qa', clientName: 'QA', clientVersion: '1' },
      },
    },
    reconnection: false,
  });
  clean.push(() => {
    socket.close();
  });
  await new Promise<void>((ok, fail) => {
    socket.once('connect', ok);
    socket.once('connect_error', fail);
  });
  await socket.timeout(1000).emitWithAck('events:subscribe', { protocolVersion: '1.0.0' });
  const reject = new Promise((resolve) => socket.once('event.rejected', resolve));
  expect(
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/events/ingest',
        headers: { authorization: 'Bearer ' + c.API_TOKEN },
        payload: { ...like, pad: 'x'.repeat(400) },
      })
    ).statusCode,
  ).toBe(413);
  expect(await reject).toMatchObject({ reason: 'oversize' });
  const failed = new Promise((resolve) => socket.once('event.failed', resolve));
  app.events.ingest(streak(1));
  const id = app.events.ingest(streak(1, false, 'different')).eventId;
  expect(await failed).toEqual({ protocolVersion: '1.0.0', type: 'event.failed', eventId: id });
  expect(app.events.get(id)).toMatchObject({
    attempts: 3,
    status: 'failed',
    failure: 'STREAK_CAPACITY',
  });
});
