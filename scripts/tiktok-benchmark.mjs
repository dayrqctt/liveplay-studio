import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../apps/backend/dist/app.js';
import { loadConfig } from '../apps/backend/dist/config/env.js';
import { MockTikTokConnector } from '../apps/backend/dist/modules/tiktok/mock.js';
import { mapTikTokEvent } from '../apps/backend/dist/modules/tiktok/mapper.js';

const roomId = '10001';
const total = 2400;
const batch = 40;
const mock = new MockTikTokConnector(roomId);
const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_PATH: ':memory:',
  LOG_LEVEL: 'silent',
  TIKTOK_ENABLED: 'true',
  TIKTOK_MAX_RETRIES: '0',
});
const app = await buildApp(config, () => mock);
const row = app.tiktok.create('benchmark');
const fixtures = [];
for (let index = 0; index < total; index++) {
  const msgId = String(10000 + index);
  const common = { msgId, roomId, createTime: '1760000000' };
  const group = Math.floor(index / 12);
  const count = index % 12;
  switch (count) {
    case 0:
      fixtures.push({ kind: 'like', data: { common, count: 3, total: '123456' } });
      break;
    case 1:
      fixtures.push(fixtures[index - 1]);
      break;
    case 2:
      fixtures.push({ kind: 'chat', data: { common, content: 'benchmark fixture' } });
      break;
    case 3:
      fixtures.push({ kind: 'follow', data: { common } });
      break;
    case 4:
      fixtures.push({ kind: 'share', data: { common } });
      break;
    case 5:
      fixtures.push({ kind: 'member', data: { common, action: 1 } });
      break;
    case 6:
      fixtures.push({ kind: 'subNotify', data: { common, subscribingStatus: 1 } });
      break;
    case 7:
      fixtures.push({ kind: 'like', data: { common, total: '123456' } });
      break;
    default:
      fixtures.push({
        kind: 'gift',
        data: {
          common,
          giftId: '20',
          groupId: String(2000 + group),
          user: { id: '11' },
          gift: { type: 1 },
          repeatCount: count - 7,
          repeatEnd: Number(count === 11),
        },
      });
  }
}
async function until(done) {
  const expires = performance.now() + 10000;
  while (!done()) {
    if (performance.now() >= expires) throw new Error('Benchmark stage timed out');
    await delay(2);
  }
}
function baseline() {
  const { rss, heapUsed } = process.memoryUsage();
  return { cpu: process.cpuUsage(), time: performance.now(), rss, heapUsed };
}
function measurement(start, peakRss = start.rss) {
  const end = process.memoryUsage();
  const cpu = process.cpuUsage(start.cpu);
  const elapsedMs = performance.now() - start.time;
  return {
    elapsedMs: Math.round(elapsedMs * 100) / 100,
    cpuMs: (cpu.user + cpu.system) / 1000,
    cpuOneCorePercent: Math.round((cpu.user + cpu.system) / elapsedMs) / 10,
    rssStartMiB: Math.round((start.rss / 1048576) * 10) / 10,
    rssEndMiB: Math.round((end.rss / 1048576) * 10) / 10,
    peakSampledRssMiB: Math.round((Math.max(peakRss, end.rss) / 1048576) * 10) / 10,
    heapDeltaMiB: Math.round(((end.heapUsed - start.heapUsed) / 1048576) * 10) / 10,
  };
}
try {
  // Populate and finish startup before setting the independent stage baselines.
  app.tiktok.connect(row.id);
  await until(() => app.events.stats().processed === 1);
  fixtures.slice(0, 120).forEach((event) => mapTikTokEvent(event, roomId));
  const mapStart = baseline();
  let mapped = 0;
  for (const fixture of fixtures) if ('event' in mapTikTokEvent(fixture, roomId)) mapped++;
  const mapping = { received: total, mapped, rejected: total - mapped, ...measurement(mapStart) };

  const counterStart = app.tiktok.metrics(row.id).counters;
  const engineStart = app.events.stats();
  let maxEngineDepth = engineStart.queue.depth;
  const stopNotices = app.events.bus.subscribe((notice) => {
    if (notice.type === 'queue.status') maxEngineDepth = Math.max(notice.depth, maxEngineDepth);
  });
  const pipelineStart = baseline();
  let sampledRss = pipelineStart.rss;
  for (let index = 0; index < fixtures.length; index += batch) {
    const input = fixtures.slice(index, index + batch);
    input.forEach((fixture) => mock.push(fixture));
    await until(
      () => app.tiktok.metrics(row.id).queueDepth === 0 && app.events.queue().depth === 0,
    );
    sampledRss = Math.max(sampledRss, process.memoryUsage().rss);
  }
  await until(() => app.events.queue().depth === 0);
  const pipelineMeasurement = measurement(pipelineStart, sampledRss);
  stopNotices();
  const engine = app.events.stats();
  const metrics = app.tiktok.metrics(row.id);
  const pipeline = {
    ...Object.fromEntries(
      Object.entries(metrics.counters).map(([key, value]) => [key, value - counterStart[key]]),
    ),
    processed: engine.processed - engineStart.processed,
    failed: engine.failed - engineStart.failed,
    connectorPeakDepth: metrics.peakQueueDepth,
    enginePeakDepth: maxEngineDepth,
    meanEngineLatencyMs:
      (engine.latencySumMs - engineStart.latencySumMs) / (engine.processed - engineStart.processed),
    ...pipelineMeasurement,
  };
  if (
    pipeline.received !== total ||
    pipeline.processed !== 2000 ||
    pipeline.duplicates !== 200 ||
    pipeline.rejected !== 200 ||
    pipeline.dropped !== 0
  ) {
    throw new Error('Unexpected benchmark counters: ' + JSON.stringify(pipeline));
  }
  console.log(
    JSON.stringify(
      { node: process.version, arch: process.arch, batch, mapping, pipeline },
      null,
      2,
    ),
  );
} finally {
  await app.close();
}
