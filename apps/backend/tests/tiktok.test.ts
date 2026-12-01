import { afterEach, expect, it, vi } from 'vitest';
import { io } from 'socket.io-client';
import { LivePlayGameClient } from '@liveplay/game-sdk';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { openDatabase } from '../src/database/database.js';
import { ConnectorFailure, type ConnectorFactory } from '../src/modules/tiktok/connector.js';
import { MockTikTokConnector } from '../src/modules/tiktok/mock.js';
import { TikTokConnector } from '../src/modules/tiktok/tiktok.js';
import { mapTikTokEvent } from '../src/modules/tiktok/mapper.js';
import { reconnectDelay } from '../src/modules/tiktok/reconnect.js';
import { ConnectionRepository } from '../src/modules/tiktok/repository.js';
import { IngestError } from '../src/modules/events/normalize.js';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const roomId = '10001';
const base = '/api/v1/tiktok/connections';
const testToken = 'test-token-with-more-than-32-characters';
const headers = { authorization: `Bearer ${testToken}` };
const common = (msgId: string) => ({ msgId, roomId, createTime: '1760000000' });
const like = (id: string) => ({
  kind: 'like',
  data: { common: common(id), count: 2, total: '9000000' },
});
const gift = (id: string, repeatCount: number, final = false) => ({
  kind: 'gift',
  data: {
    common: common(id),
    user: { id: '400' },
    giftId: '20',
    gift: { type: 1, diamondCount: 999 },
    groupId: '200',
    repeatCount,
    repeatEnd: Number(final),
  },
});

async function setup(factory: ConnectorFactory, env: NodeJS.ProcessEnv = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    LOG_LEVEL: 'silent',
    API_TOKEN: testToken,
    TIKTOK_ENABLED: 'true',
    TIKTOK_MAX_RETRIES: '0',
    ...env,
  });
  const app = await buildApp(config, factory);
  cleanup.push(() => app.close());
  const inject = (method: 'GET' | 'POST' | 'DELETE' | 'PUT', url: string, payload?: object) =>
    app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  async function create(username = 'example') {
    const response = await inject('POST', base, { username });
    expect(response.statusCode).toBe(201);
    return response.json<{ id: string }>().id;
  }
  async function connect(id: string) {
    const response = await inject('POST', `${base}/${id}/connect`);
    expect(response.statusCode).toBe(202);
    await vi.waitFor(() => expect(app.tiktok.get(id)?.state).toBe('connected'));
  }
  return { app, inject, create, connect };
}

it('protects management, validates input, prevents duplicate connections and removes inactive rows', async () => {
  const mock = new MockTikTokConnector();
  const { app, inject, create, connect } = await setup(() => mock, { TIKTOK_MAX_CONNECTIONS: '1' });
  expect((await app.inject({ url: base })).statusCode).toBe(401);
  for (const username of ['https://www.tiktok.com/@test/live', 'name.', '@', 'x/y']) {
    expect((await inject('POST', base, { username })).statusCode).toBe(400);
  }
  expect((await inject('GET', base + '?unused=1')).statusCode).toBe(400);
  expect((await inject('GET', base + '/invalid')).statusCode).toBe(400);
  const id = await create('@Example');
  expect((await inject('POST', base, { username: 'EXAMPLE' })).statusCode).toBe(409);
  expect((await inject('POST', base, { username: 'another' })).statusCode).toBe(409);
  await connect(id);
  const path = `${base}/${id}`;
  expect((await inject('GET', base)).json().items).toHaveLength(1);
  expect((await inject('GET', path)).json()).toMatchObject({
    username: 'example',
    roomId,
    state: 'connected',
    streamState: 'live',
  });
  expect((await inject('POST', path + '/connect')).statusCode).toBe(409);
  expect((await inject('DELETE', path)).statusCode).toBe(409);
  expect((await inject('POST', path + '/disconnect')).json()).toMatchObject({
    state: 'stopped',
    streamState: 'unknown',
  });
  expect((await inject('GET', path + '/metrics')).json()).toHaveProperty('counters');
  expect((await inject('DELETE', path)).statusCode).toBe(204);
  expect((await inject('GET', path)).statusCode).toBe(404);
});

it('blocks outbound connection by default and rejects two active aliases for the same room', async () => {
  const factory = vi.fn(() => new MockTikTokConnector());
  const disabled = await setup(factory, { TIKTOK_ENABLED: 'false' });
  const disabledId = await disabled.create();
  expect((await disabled.inject('POST', `${base}/${disabledId}/connect`)).statusCode).toBe(409);
  expect(factory).not.toHaveBeenCalled();
  const active = await setup(factory);
  await active.connect(await active.create());
  const alias = await active.create('alias');
  expect((await active.inject('POST', `${base}/${alias}/connect`)).statusCode).toBe(202);
  await vi.waitFor(() =>
    expect(active.app.tiktok.get(alias)).toMatchObject({
      state: 'failed',
      lastError: 'duplicate_room',
    }),
  );
});

it.each([
  ['offline', 'offline'],
  ['network', 'failed'],
  ['auth_required', 'failed'],
  ['rate_limited', 'failed'],
  ['unsupported_response', 'failed'],
] as const)(
  'classifies a %s failure as %s without leaking upstream errors',
  async (code, state) => {
    const { app, create, inject } = await setup(
      () => new MockTikTokConnector(new ConnectorFailure(code)),
    );
    const id = await create();
    expect((await inject('POST', `${base}/${id}/connect`)).statusCode).toBe(202);
    await vi.waitFor(() => expect(app.tiktok.get(id)).toMatchObject({ state, lastError: code }));
  },
);

it('backs off, reconnects, deduplicates room start and aborts a pending retry on manual disconnect', async () => {
  const first = new MockTikTokConnector();
  const second = new MockTikTokConnector();
  const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const { app, create, connect } = await setup(factory, {
    TIKTOK_MAX_RETRIES: '2',
    TIKTOK_RETRY_BASE_MS: '1000',
  });
  const id = await create();
  await connect(id);
  await vi.waitFor(() => expect(app.tiktok.metrics(id)?.counters.accepted).toBe(1));
  first.fail(new ConnectorFailure('network'));
  await vi.waitFor(() =>
    expect(app.tiktok.get(id)).toMatchObject({ state: 'reconnecting', reconnectAttempts: 1 }),
  );
  expect(factory).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(app.tiktok.metrics(id)?.counters.duplicates).toBe(1), {
    timeout: 2000,
  });
  second.fail(new ConnectorFailure('rate_limited', 120000));
  await vi.waitFor(() =>
    expect(app.tiktok.get(id)).toMatchObject({ state: 'reconnecting', reconnectAttempts: 2 }),
  );
  await app.tiktok.disconnect(id);
  expect(app.tiktok.get(id)?.state).toBe('stopped');
  expect(factory).toHaveBeenCalledTimes(2);
  expect(reconnectDelay(new ConnectorFailure('network'), 3, 1000, () => 0)).toBe(3000);
  expect(reconnectDelay(new ConnectorFailure('network'), 3, 1000, () => 1)).toBe(4000);
  expect(reconnectDelay(new ConnectorFailure('rate_limited', 180000), 1, 1000)).toBe(180000);
  expect(reconnectDelay(new ConnectorFailure('offline'), 1, 1000)).toBe(30000);
  expect(reconnectDelay(new ConnectorFailure('auth_required'), 1, 1000)).toBeUndefined();
});

it('maps interactions, rejects unusable fields and applies gift deltas and dedup in the Event Engine', async () => {
  const mock = new MockTikTokConnector();
  const { app, create, connect } = await setup(() => mock);
  const id = await create();
  const deltas: number[] = [];
  const types: string[] = [];
  app.events.bus.subscribe((signal) => {
    if (signal.type === 'normalized') {
      types.push(signal.event.eventType);
      if (signal.gift) deltas.push(signal.gift.delta);
    }
  });
  await connect(id);
  for (const message of [
    gift('10', 2),
    gift('10', 2),
    gift('11', 1),
    gift('12', 5, true),
    gift('13', 6),
  ])
    mock.push(message);
  mock.push({ kind: 'gift', data: { ...gift('14', 1).data, groupId: '' } });
  mock.push({ kind: 'like', data: { common: common('15'), total: '9000000' } });
  mock.push({ kind: 'chat', data: { common: common('16'), content: 'hello' } });
  mock.push({ kind: 'follow', data: { common: common('17') } });
  mock.push({ kind: 'share', data: { common: common('18') } });
  mock.push({ kind: 'member', data: { common: common('19'), action: 1 } });
  mock.push({ kind: 'subNotify', data: { common: common('20'), subscribingStatus: 1 } });
  mock.push({ kind: 'subNotify', data: { common: common('21'), subscribingStatus: 4 } });
  mock.push(like('22'));
  mock.push({ kind: 'streamEnd', data: { common: common('23'), action: 3 } });
  mock.fail(new ConnectorFailure('offline'));
  await vi.waitFor(() =>
    expect(types).toEqual([
      'stream.start',
      'gift',
      'gift',
      'gift',
      'gift',
      'comment',
      'follow',
      'share',
      'join',
      'subscribe',
      'like',
      'stream.end',
    ]),
  );
  expect(deltas).toEqual([2, 0, 3, 0]);
  expect(app.tiktok.get(id)).toMatchObject({ state: 'offline', streamState: 'ended' });
  expect(app.tiktok.metrics(id)?.counters).toMatchObject({
    accepted: 12,
    duplicates: 1,
    rejected: 2,
    unsupported: 1,
  });
  expect(mapTikTokEvent(like('22'), roomId)).toEqual({
    event: {
      source: 'tiktok',
      sourceEventId: '22',
      streamId: roomId,
      occurredAt: '2025-10-09T08:53:20.000Z',
      eventType: 'like',
      payload: { count: 2 },
    },
  });
  expect(
    mapTikTokEvent(
      { kind: 'share', data: { common: { msgId: '44', createTime: 'invalid' } } },
      roomId,
    ),
  ).toEqual({
    event: {
      source: 'tiktok',
      sourceEventId: '44',
      streamId: roomId,
      eventType: 'share',
      payload: {},
    },
  });
});

it('bounds the ingress FIFO, retries full Event Engine admission and counts overload drops', async () => {
  const mock = new MockTikTokConnector();
  const { app, create, connect } = await setup(() => mock, {
    TIKTOK_QUEUE_CAPACITY: '2',
    TIKTOK_QUEUE_WAIT_MS: '300',
  });
  const id = await create();
  await connect(id);
  await vi.waitFor(() => expect(app.tiktok.metrics(id)?.counters.accepted).toBe(1));
  const admit = app.events.ingest.bind(app.events);
  const spy = vi.spyOn(app.events, 'ingest').mockImplementationOnce(() => {
    throw new IngestError('full', 503);
  });
  mock.push(like('100'));
  mock.push(like('101'));
  mock.push(like('102'));
  await vi.waitFor(() =>
    expect(app.tiktok.metrics(id)).toMatchObject({
      counters: { accepted: 3, dropped: 1 },
      queueDepth: 0,
      peakQueueDepth: 2,
    }),
  );
  expect(spy).toHaveBeenCalledTimes(3);
  spy.mockImplementation(() => {
    throw new IngestError('full', 503);
  });
  mock.push(like('103'));
  await vi.waitFor(() => expect(app.tiktok.metrics(id)?.counters.dropped).toBe(2));
  spy.mockImplementation(admit);
});

it('aborts a pending connection on shutdown and recovers stale lifecycle rows on startup', async () => {
  const close = vi.fn(async () => {});
  const open = vi.fn(
    (_username, _listener, signal: AbortSignal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  const { app, create, inject } = await setup(() => ({ open, close }));
  const id = await create();
  await inject('POST', `${base}/${id}/connect`);
  await vi.waitFor(() => expect(open).toHaveBeenCalled());
  await app.close();
  cleanup.pop();
  expect(close).toHaveBeenCalledOnce();

  const db = await openDatabase(':memory:');
  cleanup.push(db.close);
  const repo = new ConnectionRepository(db.client);
  const row = repo.create('restarting');
  repo.save({ ...row, state: 'connected', roomId, streamState: 'live' });
  expect(new ConnectionRepository(db.client).get(row.id)).toMatchObject({
    state: 'stopped',
    roomId,
    streamState: 'unknown',
    lastError: 'process_restart',
  });
});

it('stops at public lookup failures without redirects or alternate upstream routes', async () => {
  const cases: Array<[Response, string]> = [
    [new Response('', { status: 403 }), 'auth_required'],
    [new Response('', { status: 429, headers: { 'retry-after': '60' } }), 'rate_limited'],
    [
      new Response('', { status: 302, headers: { location: 'https://example.com' } }),
      'unsupported_response',
    ],
    [new Response('<html>challenge</html>'), 'unsupported_response'],
    [
      new Response(
        '<script id="SIGI_STATE" type="application/json">{"LiveRoom":{"liveRoomUserInfo":{"liveRoom":{"status":4}}}}</script>',
      ),
      'offline',
    ],
  ];
  const listener = { event: vi.fn(), closed: vi.fn(), warning: vi.fn() };
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  for (const [response, code] of cases) {
    fetchMock.mockReset().mockResolvedValueOnce(response);
    await expect(
      new TikTokConnector().open('example', listener, new AbortController().signal),
    ).rejects.toMatchObject({ code });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://www.tiktok.com/@example/live',
      expect.objectContaining({ redirect: 'manual' }),
    );
  }
  expect(listener.event).not.toHaveBeenCalled();
});

it('rejects a signer-supplied WebSocket outside TikTok domains before connecting', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          '<script id="SIGI_STATE" type="application/json">{"LiveRoom":{"liveRoomUserInfo":{"user":{"roomId":"10001"},"liveRoom":{"status":2}}}}</script>',
        ),
      ),
  );
  const { RouteConfig } = await import('tiktok-live-connector');
  const sign = vi.spyOn(RouteConfig, 'fetchSignedWebSocketFromProvider').mockResolvedValue({
    fetchResult: {
      cursor: 'fixture',
      internalExt: 'fixture',
      pushServer: 'wss://example.com/fixture',
    },
  } as Awaited<ReturnType<typeof RouteConfig.fetchSignedWebSocketFromProvider>>);
  const connector = new TikTokConnector();
  cleanup.push(() => connector.close());
  const listener = { event: vi.fn(), closed: vi.fn(), warning: vi.fn() };
  await expect(
    connector.open('example', listener, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'unsupported_response' });
  expect(sign).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ roomId, authenticateWs: false, useMobile: false }),
  );
  expect(listener.event).not.toHaveBeenCalled();
});

it('delivers mock TikTok events through the trigger, outbox, authenticated monitoring and Game SDK', async () => {
  const mock = new MockTikTokConnector();
  const { app, inject, create, connect } = await setup(() => mock);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback address');
  const url = `http://127.0.0.1:${address.port}`;
  await inject('POST', '/api/v1/games', { id: 'arena', name: 'Arena', version: '1.0.0' });
  await inject('PUT', '/api/v1/games/arena/capabilities/add_score', {
    parameters: { amount: { type: 'integer', required: true, min: 1, max: 100 } },
  });
  const session = (
    await inject('POST', '/api/v1/game-sessions', { gameId: 'arena', streamId: roomId })
  ).json();
  await inject('POST', `/api/v1/game-sessions/${session.id}/start`, {});
  const issued = (
    await inject('POST', `/api/v1/game-sessions/${session.id}/credentials`, {
      expiresInSeconds: 3600,
    })
  ).json();
  const game = new LivePlayGameClient({
    url,
    credential: issued.credential,
    handshake: {
      protocolVersion: '1.0.0',
      gameId: 'arena',
      sessionId: session.id,
      gameVersion: '1.0.0',
      clientId: 'tiktok-test',
      clientName: 'Test',
      clientVersion: '1.0.0',
    },
  });
  let score = 0;
  game.onCommand('add_score', z.strictObject({ amount: z.number().int() }), ({ amount }) => {
    score += amount;
  });
  cleanup.push(() => game.dispose());
  game.connect();
  await vi.waitFor(() => expect(game.connected).toBe(true));
  const monitor = io(url, {
    transports: ['websocket'],
    auth: {
      token: testToken,
      handshake: {
        protocolVersion: '1.0.0',
        client: {
          clientId: 'monitor',
          clientName: 'Monitor',
          clientVersion: '1.0.0',
          capabilities: [],
        },
      },
    },
  });
  cleanup.push(() => {
    monitor.close();
  });
  await new Promise<void>((resolve, reject) => {
    monitor.once('connect', resolve);
    monitor.once('connect_error', reject);
  });
  const subscription = await monitor
    .timeout(1000)
    .emitWithAck('events:subscribe', { protocolVersion: '1.0.0' });
  expect(subscription).toEqual({ subscribed: true });
  const notice = vi.fn();
  monitor.on('connector.state', notice);
  expect(
    (
      await inject('POST', '/api/v1/triggers', {
        name: 'tiktok-like',
        eventType: 'like',
        cooldown: {},
        actions: [{ actionType: 'add_score', gameId: 'arena', parameters: { amount: 5 } }],
      })
    ).statusCode,
  ).toBe(201);
  const id = await create();
  await connect(id);
  mock.push(like('51'));
  mock.push(like('51'));
  await vi.waitFor(async () =>
    expect(
      (await inject('GET', '/api/v1/commands/deliveries?limit=1')).json().items[0],
    ).toMatchObject({ status: 'completed' }),
  );
  expect(notice).toHaveBeenCalledWith(
    expect.objectContaining({
      connectionId: id,
      state: 'connected',
      streamState: 'live',
      streamId: roomId,
    }),
  );
  expect(score).toBe(5);
  expect(app.tiktok.metrics(id)?.counters.duplicates).toBe(1);
});
