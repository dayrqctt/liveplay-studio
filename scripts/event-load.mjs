import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildApp } from '../apps/backend/dist/app.js';
import { loadConfig } from '../apps/backend/dist/config/env.js';

// Closed local experiment: pass authenticated requests through Fastify into a real WAL file.
for (const target of [10, 50, 100]) {
  const dir = await mkdtemp(join(tmpdir(), 'liveplay-bench-'));
  const c = loadConfig({
    DATABASE_PATH: join(dir, 'test.sqlite'),
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
  });
  const app = await buildApp(c);
  try {
    await app.ready();
    app.triggers.rules.create({
      name: 'benchmark-like-action',
      description: 'Synthetic benchmark rule',
      enabled: true,
      priority: 0,
      eventType: 'like',
      cooldown: {},
      actions: [{ actionType: 'add_score', parameters: { amount: 1 } }],
    });
    const elapsed = [];
    let peakDepth = 0,
      peakRSS = process.memoryUsage().rss;
    const startRSS = peakRSS;
    app.events.bus.subscribe((n) => {
      if (n.type === 'normalized') elapsed.push(Date.now() - Date.parse(n.event.receivedAt));
      if (n.type === 'queue.status') peakDepth = Math.max(peakDepth, n.depth);
    });
    const start = performance.now(),
      cpu = process.cpuUsage(),
      total = target * 5;
    let windowCpu = cpu,
      windowStart = start;
    for (let i = 0; i < total; i++) {
      const delay = start + (i * 1000) / target - performance.now();
      if (delay > 0) await sleep(delay);
      const repeat = i % 10 === 9;
      const seq = repeat ? i - 1 : i;
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/events/ingest',
        headers: { authorization: 'Bearer ' + c.API_TOKEN },
        payload: {
          eventType: 'like',
          source: 'load',
          streamId: 's' + (seq % 4),
          sourceEventId: String(seq),
          payload: { count: 1 },
        },
      });
      assert.equal(response.statusCode, repeat ? 200 : 202);
      peakRSS = Math.max(peakRSS, process.memoryUsage().rss);
      if (peakRSS > 256 * 1024 ** 2 || app.events.queue().depth > 256)
        throw Error('resource limit');
      if (performance.now() - windowStart >= 1000) {
        const usage = process.cpuUsage(windowCpu);
        if ((usage.user + usage.system) / (performance.now() - windowStart) > 800)
          throw Error('CPU guard');
        windowStart = performance.now();
        windowCpu = process.cpuUsage();
      }
    }
    while (app.events.queue().depth) {
      if (performance.now() - start > 6500) throw Error('drain deadline');
      await sleep(2);
    }
    while (app.triggers.stats().outbox.pending || app.triggers.stats().outbox.processing) {
      if (performance.now() - start > 6500) throw Error('outbox drain deadline');
      await sleep(2);
    }
    await sleep(Math.max(0, start + 5000 - performance.now()));
    const seconds = (performance.now() - start) / 1000;
    const usage = process.cpuUsage(cpu),
      stats = app.events.stats(),
      triggers = app.triggers.stats();
    assert.equal(stats.processed, total - total / 10);
    assert.equal(stats.failed, 0);
    assert.equal(stats.duplicates, total / 10);
    elapsed.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        target,
        seconds: +seconds.toFixed(3),
        received: total,
        accepted: stats.accepted,
        duplicates: stats.duplicates,
        failed: stats.failed,
        rejected: stats.rejected,
        inputPerSec: +(total / seconds).toFixed(2),
        processedPerSec: +(stats.processed / seconds).toFixed(2),
        meanMs: +stats.meanLatencyMs.toFixed(2),
        p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
        maxMs: stats.maxLatencyMs,
        peakDepth,
        actionsQueued: triggers.queued,
        actionsDelivered: triggers.delivered,
        actionsFailed: triggers.failed,
        actionDuplicates: triggers.duplicates,
        outboxDepth: triggers.outbox.pending + triggers.outbox.processing,
        startMiB: +(startRSS / 2 ** 20).toFixed(1),
        peakMiB: +(peakRSS / 2 ** 20).toFixed(1),
        cpuPctOneCore: +((usage.user + usage.system) / 10000 / seconds).toFixed(1),
      }),
    );
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}
