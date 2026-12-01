import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildApp } from '../apps/backend/dist/app.js';
import { loadConfig } from '../apps/backend/dist/config/env.js';

// Bounded local experiment: isolated WAL database, real simulator API, real ingestion path.
const directory = await mkdtemp(join(tmpdir(), 'liveplay-simulator-'));
const path = join(directory, 'simulator.sqlite');
const token = 'simulator-benchmark-token-more-than-32-characters';
const app = await buildApp(
  loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: path,
    API_TOKEN: token,
    LOG_LEVEL: 'silent',
    SIMULATOR_MAX_RATE: '1000',
  }),
);
const headers = { authorization: `Bearer ${token}` };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => {
  const deadline = Date.now() + 30000;
  while (
    (app.events.queue().depth > 0 ||
      app.triggers.stats().outbox.pending > 0 ||
      app.triggers.stats().outbox.processing > 0) &&
    Date.now() < deadline
  )
    await wait(10);
};

try {
  await app.ready();
  for (const offered of [10, 50, 100]) {
    const startedAt = performance.now();
    const cpu = process.cpuUsage();
    const rss = process.memoryUsage().rss;
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/simulator/load',
      headers,
      payload: {
        kind: 'load',
        seed: offered,
        streams: ['bench-a', 'bench-b', 'bench-c', 'bench-d'],
        users: 10,
        ratePerSecond: offered,
        durationSeconds: 3,
        duplicateEvery: 10,
        mix: { gift: 20, like: 30, comment: 20, follow: 10, share: 10, join: 5, subscribe: 5 },
        gifts: { streakRatio: 0.5, minCount: 1, maxCount: 5, maxUpdates: 4 },
      },
    });
    if (response.statusCode !== 202) throw new Error(`Start failed: ${response.body}`);
    const run = response.json();
    let peakDepth = 0;
    while (run.state === 'running') {
      peakDepth = Math.max(peakDepth, app.events.queue().depth);
      await wait(50);
      Object.assign(run, app.simulator.status(run.id));
    }
    await settle();
    const elapsed = performance.now() - startedAt;
    const usage = process.cpuUsage(cpu);
    const events = app.events.stats();
    const triggers = app.triggers.stats();
    console.log(
      JSON.stringify({
        offeredPerSecond: offered,
        submitted: run.submitted,
        accepted: run.accepted,
        duplicates: run.duplicates,
        rejected: run.rejected,
        failed: run.failed,
        state: run.state,
        simulatorRate: Number((run.submitted / (elapsed / 1000)).toFixed(2)),
        processed: events.processed,
        processedPerSecond: Number((events.processed / (elapsed / 1000)).toFixed(2)),
        latencyMeanMs: Number(events.meanLatencyMs.toFixed(2)),
        latencyMaxMs: events.maxLatencyMs,
        actionsQueued: triggers.queued,
        actionsDelivered: triggers.delivered,
        actionsFailed: triggers.failed,
        peakQueueDepth: peakDepth,
        rssMiB: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)),
        rssDeltaMiB: Number(((process.memoryUsage().rss - rss) / 1024 / 1024).toFixed(1)),
        cpuPercent: Number((((usage.user + usage.system) / 1000 / elapsed) * 100).toFixed(1)),
      }),
    );
  }
} finally {
  await app.close();
  await rm(directory, { recursive: true, force: true });
}