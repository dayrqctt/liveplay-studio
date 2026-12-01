import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildApp } from '../apps/backend/dist/app.js';
import { loadConfig } from '../apps/backend/dist/config/env.js';
import { LivePlayGameClient } from '@liveplay/game-sdk';
import { z } from 'zod';

const directory = await mkdtemp(join(tmpdir(), 'liveplay-command-load-'));
const path = join(directory, 'benchmark.sqlite');
const token = 'benchmark-token-with-more-than-32-characters';
const app = await buildApp(loadConfig({ NODE_ENV: 'test', DATABASE_PATH: path, API_TOKEN: token, LOG_LEVEL: 'silent', GAME_ACK_TIMEOUT_MS: '1000' }));
const headers = { authorization: `Bearer ${token}` };
try {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address(); if (!address || typeof address === 'string') throw new Error('Missing address');
  const base = `http://127.0.0.1:${address.port}`;
  await app.inject({ method: 'POST', url: '/api/v1/games', headers, payload: { id: 'benchmark', name: 'Benchmark', version: '1.0.0' } });
  await app.inject({ method: 'PUT', url: '/api/v1/games/benchmark/capabilities/add_score', headers, payload: { parameters: { amount: { type: 'integer', required: true, min: 1, max: 1 } } } });
  const session = (await app.inject({ method: 'POST', url: '/api/v1/game-sessions', headers, payload: { gameId: 'benchmark', streamId: 'benchmark' } })).json();
  await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/start`, headers, payload: {} });
  const credential = (await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/credentials`, headers, payload: { expiresInSeconds: 3600, label: 'benchmark' } })).json().credential;
  let count = 0;
  const client = new LivePlayGameClient({ url: base, credential, handshake: { protocolVersion: '1.0.0', gameId: 'benchmark', sessionId: session.id, gameVersion: '1.0.0', clientId: 'benchmark-client', clientName: 'Benchmark', clientVersion: '1.0.0' } });
  client.onCommand('add_score', z.object({ amount: z.number().int() }).strict(), ({ amount }) => { count += amount; }); client.connect();
  while (!client.connected) await new Promise((resolve) => setTimeout(resolve, 10));
  await app.inject({ method: 'POST', url: '/api/v1/triggers', headers, payload: { name: 'benchmark-rule', eventType: 'like', cooldown: {}, actions: [{ actionType: 'add_score', gameId: 'benchmark', parameters: { amount: 1 } }] } });
  for (const offered of [10, 50, 100]) {
    const expected = offered * 3; const start = performance.now(), cpu = process.cpuUsage(), memory = process.memoryUsage().rss;
    for (let i = 0; i < expected; i++) {
      const due = start + (i * 1000) / offered; const wait = due - performance.now(); if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      await app.inject({ method: 'POST', url: '/api/v1/events/ingest', headers, payload: { source: 'benchmark', streamId: 'benchmark', sourceEventId: `${offered}-${i}`, eventType: 'like', payload: { count: 1 } } });
    }
    const deadline = Date.now() + 10000;
    while ((count < expected || app.events.queue().depth > 0) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    const elapsed = performance.now() - start; const usage = process.cpuUsage(cpu); const commands = (await app.inject({ url: '/api/v1/commands/metrics', headers })).json();
    console.log(JSON.stringify({ offeredPerSecond: offered, acceptedEvents: expected, executed: count, actualEventsPerSecond: Number((expected / (elapsed / 1000)).toFixed(2)), deliveryLatencyMs: Number(commands.averageDeliveryLatencyMs.toFixed(2)), acknowledgementLatencyMs: Number(commands.averageAcknowledgementLatencyMs.toFixed(2)), pendingCommands: commands.pendingCommands, retries: commands.retries, failedDeliveries: commands.failedDeliveries, rssMiB: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)), rssDeltaMiB: Number(((process.memoryUsage().rss - memory) / 1024 / 1024).toFixed(1)), cpuPercent: Number((((usage.user + usage.system) / 1000 / elapsed) * 100).toFixed(1)) }));
    count = 0;
  }
  client.dispose();
} finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
