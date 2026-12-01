import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { loadConfig } from '../src/config/env.js';
import { openDatabase, runMigrations } from '../src/database/database.js';
import { serverMetadata } from '../src/database/schema.js';
import { buildApp } from '../src/app.js';
import { EventEnvelopeSchema, HandshakeSchema, PROTOCOL_VERSION } from '@liveplay/shared-protocol';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

function config(databasePath = ':memory:') {
  return loadConfig({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '8787',
    DATABASE_PATH: databasePath,
    API_TOKEN: 'test-token-with-more-than-32-characters',
    LOG_LEVEL: 'silent',
    CORS_ORIGINS: 'http://localhost',
    DOCS_ENABLED: 'false',
  });
}

describe('configuration', () => {
  it('uses secure local defaults and creates development token', () => {
    const value = loadConfig({ NODE_ENV: 'development' });
    expect(value.HOST).toBe('127.0.0.1');
    expect(value.PORT).toBe(8787);
    expect(value.API_TOKEN.length).toBeGreaterThan(32);
  });
  it('rejects missing or weak production secrets and wildcard CORS', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow('API_TOKEN is required');
    expect(() => loadConfig({ NODE_ENV: 'production', API_TOKEN: 'weak' })).toThrow('at least 32');
    expect(() => loadConfig({ CORS_ORIGINS: '*' })).toThrow('Wildcard');
  });
  it('rejects invalid ports', () =>
    expect(() => loadConfig({ PORT: '70000' })).toThrow('Invalid environment'));
});

describe('database foundation', () => {
  it('applies versioned migrations idempotently and enforces foreign keys', async () => {
    const database = await openDatabase(':memory:');
    cleanups.push(async () => database.close());
    expect(database.client.prepare('SELECT version FROM schema_migrations').all()).toHaveLength(7);
    database.client.exec(
      'CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (parent_id INTEGER REFERENCES parent(id));',
    );
    expect(() => database.client.prepare('INSERT INTO child VALUES (42)').run()).toThrow();
    await expect(
      database.db.transaction(async (tx) => {
        await tx
          .insert(serverMetadata)
          .values({ key: 'rolled-back', value: 'x', updatedAt: new Date().toISOString() });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(
      database.client
        .prepare("SELECT count(*) AS n FROM server_metadata WHERE key = 'rolled-back'")
        .get(),
    ).toMatchObject({ n: 0 });
    const before = database.client.prepare('SELECT count(*) AS n FROM schema_migrations').get() as {
      n: number;
    };
    await import('../src/database/database.js').then(({ runMigrations }) =>
      runMigrations(database.client),
    );
    expect(
      (
        database.client.prepare('SELECT count(*) AS n FROM schema_migrations').get() as {
          n: number;
        }
      ).n,
    ).toBe(before.n);
  });
  it('upgrades a Phase 6 database without changing existing records', async () => {
    const database = await openDatabase(':memory:');
    cleanups.push(async () => database.close());
    database.client.exec(`
      DROP TABLE tiktok_connections;
      DELETE FROM schema_migrations WHERE version='0007_tiktok_connections';
      INSERT INTO server_metadata (key, value, updated_at) VALUES ('phase6', 'preserved', '2026-01-01');
    `);
    runMigrations(database.client);
    runMigrations(database.client);
    expect(database.client.prepare('SELECT version FROM schema_migrations').all()).toHaveLength(7);
    expect(database.client.prepare('SELECT * FROM tiktok_connections').all()).toEqual([]);
    expect(database.client.prepare("SELECT value FROM server_metadata WHERE key='phase6'").get()).toMatchObject({ value: 'preserved' });
  });
  it('initializes a temporary file database', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'liveplay-test-'));
    const database = await openDatabase(join(directory, 'test.sqlite'));
    expect(database.client.prepare('PRAGMA journal_mode').get()).toMatchObject({
      journal_mode: 'wal',
    });
    expect(database.client.prepare('PRAGMA foreign_keys').get()).toMatchObject({ foreign_keys: 1 });
    database.close();
    cleanups.push(async () => rm(directory, { recursive: true, force: true }));
  });
});

describe('shared protocol', () => {
  it('accepts valid versioned handshakes and events and rejects invalid payloads', () => {
    expect(
      HandshakeSchema.safeParse({
        protocolVersion: PROTOCOL_VERSION,
        client: {
          clientId: 'game-1',
          clientName: 'Sample',
          clientVersion: '1.0',
          capabilities: [],
        },
      }).success,
    ).toBe(true);
    expect(HandshakeSchema.safeParse({ protocolVersion: '0.9', client: {} }).success).toBe(false);
    expect(
      EventEnvelopeSchema.safeParse({
        protocolVersion: PROTOCOL_VERSION,
        messageId: 'not-a-uuid',
        type: 'gift',
        timestamp: new Date().toISOString(),
        payload: {},
      }).success,
    ).toBe(false);
  });
});

describe('HTTP and Socket.IO integration', () => {
  it('serves health/readiness, protects admin routes, authenticates sockets, and closes gracefully', async () => {
    const app = await buildApp(config());
    cleanups.push(async () => {
      if (!app.server.listening) return;
      await app.close();
    });
    const health = await app.inject('/health');
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok', protocolVersion: PROTOCOL_VERSION });
    expect((await app.inject('/ready')).statusCode).toBe(200);
    const missing = await app.inject('/missing');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({
      error: { code: 'NOT_FOUND' },
      requestId: expect.any(String),
    });
    expect((await app.inject('/api/v1/status')).statusCode).toBe(401);
    expect(
      (await app.inject({ url: '/api/v1/status', headers: { authorization: 'Bearer wrong' } }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          url: '/api/v1/status',
          headers: { authorization: `Bearer ${config().API_TOKEN}` },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          url: '/api/v1/metrics',
          headers: { authorization: `Bearer ${config().API_TOKEN}` },
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject('/docs')).statusCode).toBe(404);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('Missing TCP address');
    const base = `http://127.0.0.1:${address.port}`;
    const validHandshake = {
      protocolVersion: PROTOCOL_VERSION,
      client: {
        clientId: 'test-game',
        clientName: 'Test game',
        clientVersion: '1.0.0',
        capabilities: ['commands'],
      },
    };
    const unauthorized = createClient(base, {
      auth: { token: 'wrong', handshake: validHandshake },
      transports: ['websocket'],
    });
    const unauthorizedResult = await new Promise<string>((resolve) =>
      unauthorized.once('connect_error', (error) => resolve(error.message)),
    );
    expect(unauthorizedResult).toBe('unauthorized');
    unauthorized.close();
    const invalidHandshake = createClient(base, {
      auth: { token: config().API_TOKEN, handshake: { protocolVersion: '0.1.0' } },
      transports: ['websocket'],
    });
    const handshakeResult = await new Promise<string>((resolve) =>
      invalidHandshake.once('connect_error', (error) => resolve(error.message)),
    );
    expect(handshakeResult).toBe('invalid_handshake');
    invalidHandshake.close();
    const client: Socket = createClient(base, {
      auth: { token: config().API_TOKEN, handshake: validHandshake },
      transports: ['websocket'],
    });
    cleanups.push(async () => {
      client.close();
    });
    const welcome = await new Promise<{ protocolVersion: string }>((resolve, reject) => {
      client.once('server:welcome', resolve);
      client.once('connect_error', reject);
    });
    expect(welcome.protocolVersion).toBe(PROTOCOL_VERSION);
    const ack = await new Promise<{ valid: boolean }>((resolve) =>
      client.emit(
        'client:heartbeat',
        { protocolVersion: PROTOCOL_VERSION, timestamp: new Date().toISOString() },
        resolve,
      ),
    );
    expect(ack.valid).toBe(true);
    const invalidAck = await new Promise<{ valid: boolean }>((resolve) =>
      client.emit('client:heartbeat', {}, resolve),
    );
    expect(invalidAck.valid).toBe(false);
    client.close();
    await app.close();
  });
});
