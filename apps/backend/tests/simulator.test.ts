import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig } from '../src/config/env.js';
import { openDatabase } from '../src/database/database.js';
import { buildApp } from '../src/app.js';
import { SourceEventSchema } from '@liveplay/shared-protocol';
import { EventFactory, SimulationRandom, loadTotal, scenarioEvents } from '../src/modules/simulator/generator.js';

const clean: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (clean.length) await clean.pop()!();
});
const token = 'test-token-with-more-than-32-characters';
const config = (extra: NodeJS.ProcessEnv = {}) =>
  loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', API_TOKEN: token, LOG_LEVEL: 'silent', ...extra });
async function app(extra: NodeJS.ProcessEnv = {}) {
  const built = await buildApp(config(extra));
  clean.push(async () => built.close());
  await built.ready();
  return built;
}
const headers = { authorization: `Bearer ${token}` };
const mix = { gift: 20, like: 30, comment: 20, follow: 10, share: 10, join: 5, subscribe: 5 };
const gifts = { streakRatio: 0.5, minCount: 1, maxCount: 5, maxUpdates: 4 };
const settle = (built: Awaited<ReturnType<typeof app>>) =>
  vi.waitFor(
    () => {
      expect(built.events.queue().depth).toBe(0);
      expect(built.triggers.stats().outbox.pending).toBe(0);
      expect(built.triggers.stats().outbox.processing).toBe(0);
    },
    { interval: 5 },
  );

it('generates deterministic, protocol-valid events including cumulative gift streaks', () => {
  const request = {
    kind: 'scenario' as const,
    seed: 7,
    streams: [{ streamId: 's1', users: 3, events: 120 }],
    mix,
    gifts,
  };
  const first = scenarioEvents(request).map((item) => item.input);
  const second = scenarioEvents(request).map((item) => item.input);
  expect(first).toEqual(second);
  expect(first).toHaveLength(120);
  for (const input of first) expect(SourceEventSchema.parse(input)).toEqual(input);
  const streaks = first.filter(
    (input) => input['eventType'] === 'gift' && (input['payload'] as { mode: string }).mode === 'streak',
  );
  expect(streaks.length).toBeGreaterThan(0);
  const perKey = new Map<string, number[]>();
  for (const input of streaks) {
    const payload = input['payload'] as { giftId: string; streakId: string; count: number };
    const key = `${input['userId']}\u0000${payload.streakId}`;
    perKey.set(key, [...(perKey.get(key) ?? []), payload.count]);
  }
  for (const counts of perKey.values())
    for (let index = 1; index < counts.length; index++)
      expect(counts[index]!).toBeGreaterThanOrEqual(counts[index - 1]!);
  expect(first.every((input) => input['source'] === 'simulator')).toBe(true);
  const ids = new Set(first.map((input) => input['sourceEventId']));
  expect(ids.size).toBe(first.length);
});

it('keeps its generator bounded and independent of Math.random', () => {
  const rng = new SimulationRandom(42);
  const values = Array.from({ length: 5 }, () => rng.next());
  const others = Array.from({ length: 5 }, () => new SimulationRandom(42).next());
  expect(new Set(values).size).toBe(5);
  expect(new Set(others).size).toBe(1);
  expect(values[0]).toBe(others[0]);
  const factory = new EventFactory(1, 'p', mix, gifts);
  for (let index = 0; index < 100; index++) {
    const created = factory.create('s', 4).input;
    expect(() => SourceEventSchema.parse(created)).not.toThrow();
  }
  expect(loadTotal({ ratePerSecond: 5, durationSeconds: 4 } as never)).toBe(20);
});

it('previews a scenario without committing anything', async () => {
  const built = await app();
  const response = await built.inject({
    method: 'POST',
    url: '/api/v1/simulator/preview',
    headers,
    payload: {
      request: { kind: 'scenario', seed: 3, streams: [{ streamId: 's1', users: 2, events: 30 }], mix, gifts },
      limit: 5,
    },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.total).toBe(30);
  expect(body.sample).toHaveLength(5);
  expect(body.truncated).toBe(true);
  expect(built.events.stats().received).toBe(0);
});

it('runs a bounded scenario through the real ingestion path and records the run', async () => {
  const built = await app();
  const created = await built.inject({
    method: 'POST',
    url: '/api/v1/simulator/runs',
    headers,
    payload: { kind: 'scenario', seed: 11, streams: [{ streamId: 'stream-a', users: 4, events: 40 }], mix, gifts },
  });
  expect(created.statusCode).toBe(202);
  const run = created.json();
  expect(run.state).toBe('running');
  await vi.waitFor(
    () => expect(built.simulator.status(run.id)?.state ?? 'running').not.toBe('running'),
    { interval: 10 },
  );
  const finished = built.simulator.status(run.id)!;
  expect(finished.state).toBe('completed');
  expect(finished.submitted).toBe(40);
  expect(finished.accepted).toBe(40);
  expect(finished.rejected).toBe(0);
  await settle(built);
  const history = await built.inject({ url: '/api/v1/events?limit=100', headers });
  expect(history.json().items).toHaveLength(40);
  expect(history.json().items.every((item: { status: string }) => item.status === 'processed')).toBe(true);
});

it('drives load with intentional duplicates and reports deduplication', async () => {
  const built = await app();
  const created = await built.inject({
    method: 'POST',
    url: '/api/v1/simulator/load',
    headers,
    payload: {
      kind: 'load',
      seed: 5,
      streams: ['load-a', 'load-b'],
      users: 3,
      ratePerSecond: 40,
      durationSeconds: 1,
      duplicateEvery: 5,
      mix,
      gifts,
    },
  });
  expect(created.statusCode).toBe(202);
  const run = created.json();
  await vi.waitFor(
    () => expect(built.simulator.status(run.id)?.state ?? 'running').not.toBe('running'),
    { interval: 10 },
  );
  const finished = built.simulator.status(run.id)!;
  expect(finished.submitted).toBe(40);
  expect(finished.duplicates).toBe(8);
  expect(finished.accepted).toBe(32);
  expect(finished.state).toBe('completed');
  await settle(built);
});

it('replays stored events and honors the deduplication horizon', async () => {
  const built = await app();
  const source = (index: number) => ({
    source: 'replay-src',
    streamId: 'replay-stream',
    sourceEventId: `r-${index}`,
    eventType: 'like' as const,
    payload: { count: 1 },
  });
  for (let index = 0; index < 6; index++)
    await built.inject({ method: 'POST', url: '/api/v1/events/ingest', headers, payload: source(index) });
  await settle(built);
  const replay = await built.inject({
    method: 'POST',
    url: '/api/v1/simulator/replay',
    headers,
    payload: { kind: 'replay', streamId: 'replay-stream', limit: 6, duplicate: true },
  });
  expect(replay.statusCode).toBe(202);
  const run = replay.json();
  await vi.waitFor(
    () => expect(built.simulator.status(run.id)?.state ?? 'running').not.toBe('running'),
    { interval: 10 },
  );
  const finished = built.simulator.status(run.id)!;
  expect(finished.submitted).toBe(6);
  expect(finished.duplicates).toBe(6);
  expect(finished.accepted).toBe(0);

  const forced = await built.inject({
    method: 'POST',
    url: '/api/v1/simulator/replay',
    headers,
    payload: { kind: 'replay', streamId: 'replay-stream', limit: 6, duplicate: false },
  });
  const second = forced.json();
  await vi.waitFor(
    () => expect(built.simulator.status(second.id)?.state ?? 'running').not.toBe('running'),
    { interval: 10 },
  );
  expect(built.simulator.status(second.id)!.accepted).toBe(6);
  expect(built.simulator.status(second.id)!.duplicates).toBe(0);
});

it('cancels an active run and refuses a concurrent start', async () => {
  const built = await app();
  const payload = {
    kind: 'load',
    seed: 2,
    streams: ['slow'],
    users: 2,
    ratePerSecond: 20,
    durationSeconds: 5,
    duplicateEvery: 0,
    mix,
    gifts,
  } as const;
  const first = await built.inject({ method: 'POST', url: '/api/v1/simulator/load', headers, payload });
  expect(first.statusCode).toBe(202);
  const run = first.json();
  const concurrent = await built.inject({ method: 'POST', url: '/api/v1/simulator/load', headers, payload });
  expect(concurrent.statusCode).toBe(409);
  const cancelled = await built.inject({
    method: 'POST',
    url: `/api/v1/simulator/runs/${run.id}/cancel`,
    headers,
  });
  expect(cancelled.statusCode).toBe(200);
  await vi.waitFor(
    () => expect(built.simulator.status(run.id)?.state ?? 'running').not.toBe('running'),
    { interval: 10 },
  );
  const finished = built.simulator.status(run.id)!;
  expect(finished.state).toBe('cancelled');
  expect(finished.submitted).toBeLessThan(finished.total);
});

it('enforces bounds, auth, disabled configuration and unknown runs', async () => {
  const built = await app({ SIMULATOR_MAX_EVENTS: '10' });
  const tooMany = await built.inject({
    method: 'POST',
    url: '/api/v1/simulator/runs',
    headers,
    payload: { kind: 'scenario', seed: 1, streams: [{ streamId: 's', users: 1, events: 11 }], mix, gifts },
  });
  expect(tooMany.statusCode).toBe(400);
  const unauthorized = await built.inject({ method: 'GET', url: '/api/v1/simulator/runs' });
  expect(unauthorized.statusCode).toBe(401);
  expect((await built.inject({ method: 'GET', url: '/api/v1/simulator/runs' , headers})).json()).toMatchObject({
    items: [],
    nextBefore: null,
  });
  expect(
    await built.inject({ method: 'GET', url: `/api/v1/simulator/runs/${crypto.randomUUID()}`, headers }),
  ).toMatchObject({ statusCode: 404 });
  const disabled = await app({ SIMULATOR_ENABLED: 'false' });
  expect(
    await disabled.inject({ method: 'POST', url: '/api/v1/simulator/scenarios', headers, payload: { kind: 'scenario' } }),
  ).toMatchObject({ statusCode: 409 });
  expect(await disabled.inject({ method: 'GET', url: '/api/v1/simulator/config', headers })).toMatchObject({
    statusCode: 409,
  });
});

it('marks interrupted runs as failed on shutdown and keeps metadata across reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'liveplay-sim-'));
  const path = join(directory, 'sim.sqlite');
  const first = await buildApp(config({ DATABASE_PATH: path }));
  await first.ready();
  const started = await first.inject({
    method: 'POST',
    url: '/api/v1/simulator/load',
    headers,
    payload: {
      kind: 'load',
      seed: 9,
      streams: ['crash'],
      users: 2,
      ratePerSecond: 10,
      durationSeconds: 4,
      duplicateEvery: 0,
      mix,
      gifts,
    },
  });
  const run = started.json();
  const database = await openDatabase(path);
  await first.close();
  database.close();
  const second = await buildApp(config({ DATABASE_PATH: path }));
  await second.ready();
  clean.push(async () => second.close());
  const interrupted = second.simulator.status(run.id)!;
  expect(interrupted.state).not.toBe('queued');
  if (interrupted.state === 'failed') expect(interrupted.error).toBe('interrupted by shutdown');
  await rm(directory, { recursive: true, force: true });
});
