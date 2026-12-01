import { afterEach, expect, it, vi } from 'vitest';
import { io as rawClient } from 'socket.io-client';
import { LivePlayGameClient } from '@liveplay/game-sdk';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';

const clean: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (clean.length) await clean.pop()!(); });
const config = () => loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', LOG_LEVEL: 'silent', API_TOKEN: 'test-token-with-more-than-32-characters', GAME_ACK_TIMEOUT_MS: '150', GAME_COMMAND_TTL_MS: '1000' });

it('delivers a targeted outbox action through the authenticated game gateway and SDK', async () => {
  const c = config(); const app = await buildApp(c); clean.push(() => app.close());
  await app.listen({ host: '127.0.0.1', port: 0 }); const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('missing address'); const base = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: `Bearer ${c.API_TOKEN}` };
  await app.inject({ method: 'POST', url: '/api/v1/games', headers, payload: { id: 'arena', name: 'Arena', version: '1.0.0' } });
  await app.inject({ method: 'PUT', url: '/api/v1/games/arena/capabilities/add_score', headers, payload: { parameters: { amount: { type: 'integer', required: true, min: 1, max: 100 } } } });
  const session = (await app.inject({ method: 'POST', url: '/api/v1/game-sessions', headers, payload: { gameId: 'arena', streamId: 'stream' } })).json();
  await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/start`, headers, payload: {} });
  const issued = (await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/credentials`, headers, payload: { expiresInSeconds: 3600, label: 'test' } })).json();
  let score = 0;
  const client = new LivePlayGameClient({ url: base, credential: issued.credential, handshake: { protocolVersion: '1.0.0', gameId: 'arena', sessionId: session.id, gameVersion: '1.0.0', clientId: 'reference', clientName: 'Reference', clientVersion: '1.0.0' } });
  client.onCommand('add_score', z.object({ amount: z.number().int() }).strict(), ({ amount }) => { score += amount; });
  client.connect(); clean.push(() => client.dispose()); await vi.waitFor(() => expect(client.connected).toBe(true));
  const rule = await app.inject({ method: 'POST', url: '/api/v1/triggers', headers, payload: { name: 'score-game', eventType: 'like', cooldown: {}, actions: [{ actionType: 'add_score', gameId: 'arena', parameters: { amount: 5 } }] } });
  expect(rule.statusCode).toBe(201);
  await app.inject({ method: 'POST', url: '/api/v1/events/ingest', headers, payload: { source: 'test', streamId: 'stream', sourceEventId: 'one', eventType: 'like', payload: { count: 1 } } });
  await vi.waitFor(() => expect(score).toBe(5));
  await vi.waitFor(async () => expect((await app.inject({ url: '/api/v1/actions?limit=1', headers })).json().items[0].status).toBe('delivered'));
  expect((await app.inject({ url: '/api/v1/commands/deliveries?limit=1', headers })).json().items[0]).toMatchObject({ status: 'completed', gameId: 'arena', sessionId: session.id });
});

it('rejects invalid and revoked game credentials without exposing owner authentication', async () => {
  const c = config(); const app = await buildApp(c); clean.push(() => app.close()); await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address(); if (!address || typeof address === 'string') throw new Error('missing address'); const base = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: `Bearer ${c.API_TOKEN}` };
  await app.inject({ method: 'POST', url: '/api/v1/games', headers, payload: { id: 'arena', name: 'Arena', version: '1.0.0' } });
  const session = (await app.inject({ method: 'POST', url: '/api/v1/game-sessions', headers, payload: { gameId: 'arena', streamId: 'stream' } })).json(); await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/start`, headers, payload: {} });
  const issued = (await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/credentials`, headers, payload: { expiresInSeconds: 3600 } })).json();
  const auth = { handshake: { protocolVersion: '1.0.0', gameId: 'arena', sessionId: session.id, gameVersion: '1.0.0', clientId: 'x', clientName: 'X', clientVersion: '1.0.0' } };
  const invalid = rawClient(base + '/game', { transports: ['websocket'], auth: { ...auth, credential: 'bad' } });
  expect(await new Promise<string>((resolve) => invalid.once('connect_error', (error) => resolve(error.message)))).toBe('unauthorized'); invalid.close();
  await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${session.id}/credentials/${issued.id}/revoke`, headers });
  const revoked = rawClient(base + '/game', { transports: ['websocket'], auth: { ...auth, credential: issued.credential } });
  expect(await new Promise<string>((resolve) => revoked.once('connect_error', (error) => resolve(error.message)))).toBe('unauthorized'); revoked.close();
});
