import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { LivePlayGameClient } from '@liveplay/game-sdk';
import { afterEach, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { EulerHostedConnector } from '../src/modules/tiktok/euler-hosted.js';
import { advanceRound, queueAudienceLane, startRound } from '../src/signal-catch/round.js';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const roomId = '7529987624012345678';
const credential = z.object({ sessionId: z.uuid(), credential: z.string(), streamId: z.string() });
const lookup = z.object({ id: z.uuid() });
const call = promisify(execFile);

async function fixture() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  cleanup.push(
    () =>
      new Promise<void>((resolve, reject) => {
        for (const peer of server.clients) peer.terminate();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const location = server.address();
  if (!location || typeof location === 'string') throw new Error('Missing fixture address');
  const target = 'ws://127.0.0.1:' + location.port;
  const open = vi.fn<(url: URL) => WebSocket>(() => new WebSocket(target));
  const peers = new Promise<WebSocket>((resolve) => server.once('connection', resolve));
  return { open, peers };
}

function send(peer: WebSocket, ...messages: Array<{ type: string; data: object }>) {
  peer.send(JSON.stringify({ messages }));
}

function comment(msgId: string, text: string, streamId = roomId) {
  return {
    type: 'WebcastChatMessage',
    data: { common: { msgId, roomId: streamId }, content: text },
  };
}

it('requires a configured key for an enabled hosted provider', () => {
  expect(() => loadConfig({ TIKTOK_PROVIDER: 'euler', TIKTOK_ENABLED: 'true' })).toThrow(
    'TIKTOK_EULER_API_KEY',
  );
  expect(loadConfig({ TIKTOK_PROVIDER: 'euler' }).TIKTOK_ENABLED).toBe(false);
  expect(loadConfig({}).TIKTOK_PROVIDER).toBe('direct');
});

it('classifies Euler refusal without surfacing the credential or provider text', async () => {
  const provider = await fixture();
  const connector = new EulerHostedConnector('synthetic-key', provider.open);
  const opened = connector.open(
    'example_creator',
    { event: vi.fn(), closed: vi.fn(), warning: vi.fn() },
    new AbortController().signal,
  );
  const failure = expect(opened).rejects.toMatchObject({
    code: 'auth_required',
    message: 'auth_required',
  });
  const peer = await provider.peers;
  peer.close(4401, 'pretend provider private text');
  await failure;
});

it('routes a hosted chat command through ingestion and the scoped game SDK once', async () => {
  const provider = await fixture();
  const appConfig = loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    LOG_LEVEL: 'silent',
    API_TOKEN: 'euler-hosted-integration-fixture-only',
    TIKTOK_PROVIDER: 'euler',
    TIKTOK_ENABLED: 'true',
    TIKTOK_EULER_API_KEY: 'synthetic-key',
    TIKTOK_MAX_RETRIES: '0',
  });
  const app = await buildApp(
    appConfig,
    () => new EulerHostedConnector(appConfig.TIKTOK_EULER_API_KEY, provider.open),
  );
  cleanup.push(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const headers = { authorization: 'Bearer ' + appConfig.API_TOKEN };
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/tiktok/connections',
    headers,
    payload: { username: 'example_creator' },
  });
  expect(created.statusCode).toBe(201);
  const path = '/api/v1/tiktok/connections/' + lookup.parse(created.json()).id;
  expect((await app.inject({ method: 'POST', url: path + '/connect', headers })).statusCode).toBe(
    202,
  );
  const socket = await provider.peers;
  const endpoint = provider.open.mock.calls[0]?.[0];
  expect(endpoint?.origin).toBe('wss://ws.eulerstream.com');
  expect(endpoint?.searchParams.get('apiKey')).toBe('synthetic-key');
  expect(endpoint?.searchParams.get('uniqueId')).toBe('example_creator');
  send(socket, { type: 'roomInfo', data: { id_str: roomId } }, comment('1234', 'right'));
  await vi.waitFor(async () =>
    expect((await app.inject({ url: path, headers })).json()).toMatchObject({
      state: 'connected',
      roomId,
    }),
  );

  const result = await call(process.execPath, ['scripts/setup-signal-catch.mjs'], {
    env: {
      ...process.env,
      PORT: new URL(origin).port,
      API_TOKEN: appConfig.API_TOKEN,
      SIGNAL_CATCH_STREAM_ID: roomId,
    },
  });
  const setup = credential.parse(JSON.parse(result.stdout));
  expect(setup.streamId).toBe(roomId);
  const round = startRound(0);
  const game = new LivePlayGameClient({
    url: origin,
    credential: setup.credential,
    handshake: {
      protocolVersion: '1.0.0',
      gameId: 'signal-catch',
      sessionId: setup.sessionId,
      gameVersion: '1.0.0',
      clientId: 'euler-test',
      clientName: 'Euler integration fixture',
      clientVersion: '1.0.0',
    },
  });
  const handler = vi.fn(() => {
    if (!queueAudienceLane(round, 1, 100)) throw new Error('Lane unavailable');
  });
  game.onCommand(
    'custom_game_event',
    z.strictObject({ name: z.literal('select_lane'), lane: z.literal('center') }),
    handler,
  );
  cleanup.push(() => game.dispose());
  game.connect();
  await vi.waitFor(() => expect(game.connected).toBe(true));
  const target = comment('1235', 'center');
  send(
    socket,
    target,
    target,
    comment('1236', 'right', '7529987624012345600'),
    comment('1237', 'centering'),
  );
  await vi.waitFor(async () => {
    const deliveries = await app.inject({ url: '/api/v1/commands/deliveries', headers });
    expect(deliveries.json().items).toHaveLength(1);
    expect(deliveries.json().items[0]).toMatchObject({
      status: 'completed',
      sessionId: setup.sessionId,
    });
    const metrics = await app.inject({ url: path + '/metrics', headers });
    expect(metrics.json().counters).toMatchObject({ duplicates: 1, dropped: 0 });
  });
  const history = await app.inject({ url: '/api/v1/events?eventType=comment', headers });
  const comments = z
    .object({ items: z.array(z.object({ event: z.object({ sourceEventId: z.string() }) })) })
    .parse(history.json());
  expect(comments.items.map(({ event }) => event.sourceEventId).sort()).toEqual(['1235', '1237']);
  expect(handler).toHaveBeenCalledTimes(1);
  advanceRound(round, 1700);
  expect(round.target?.lane).toBe(1);
  advanceRound(round, 3400);
  expect(round.target?.lane).toBe(2);
});
