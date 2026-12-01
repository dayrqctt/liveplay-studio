import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig } from '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/database/database.js';
import { GameRepository } from '../src/modules/games/repository.js';
import { validateCapabilityPayload } from '@liveplay/shared-protocol';

const clean: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (clean.length) await clean.pop()!(); });
const config = (extra: NodeJS.ProcessEnv = {}) => loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', LOG_LEVEL: 'silent', API_TOKEN: 'test-token-with-more-than-32-characters', ...extra });
const game = (id = 'arena') => ({ id, name: `Game ${id}`, version: '1.0.0', configuration: { map: 'alpha' } });
const capability = { parameters: { amount: { type: 'integer' as const, required: true, min: -100, max: 100 } } };

it('registers validated games, rejects duplicates, and persists the Phase 4 migration', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'game-management-')); clean.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'games.sqlite'); const first = await openDatabase(path); const games = new GameRepository(first.client);
  const created = games.createGame(game()); expect(created.id).toBe('arena');
  expect(() => games.createGame(game())).toThrow('already exists'); first.close();
  const second = await openDatabase(path); clean.push(() => second.close());
  expect(second.client.prepare("SELECT version FROM schema_migrations WHERE version='0004_game_management'").get()).toBeTruthy();
  expect(new GameRepository(second.client).getGame('arena')?.configuration).toEqual({ map: 'alpha' });
});

it('validates capabilities and exposes only bounded payload contracts', async () => {
  const db = await openDatabase(':memory:'); clean.push(() => db.close()); const games = new GameRepository(db.client); games.createGame(game());
  const stored = games.putCapability('arena', { actionType: 'add_score', ...capability })!;
  expect(validateCapabilityPayload(stored, { amount: 4 })).toBe(true);
  expect(validateCapabilityPayload(stored, { amount: 101 })).toBe(false);
  expect(() => games.putCapability('arena', { actionType: 'add_score', parameters: { mode: { type: 'integer', enum: ['bad'] } } })).toThrow();
});

it('enforces session transitions, unique active game-stream routes, and recovery', async () => {
  const db = await openDatabase(':memory:'); clean.push(() => db.close()); const games = new GameRepository(db.client); games.createGame(game());
  const one = games.createSession({ gameId: 'arena', streamId: 'stream-1' });
  expect(games.transitionSession(one.id, 'start')?.state).toBe('active');
  expect(() => games.transitionSession(one.id, 'start')).toThrow('Cannot start');
  const two = games.createSession({ gameId: 'arena', streamId: 'stream-1' });
  expect(() => games.transitionSession(two.id, 'start')).toThrow('Another active');
  expect(games.transitionSession(one.id, 'stop')?.state).toBe('stopped');
  expect(games.transitionSession(one.id, 'recover', { lastReason: 'restart' })?.state).toBe('recovering');
  expect(games.transitionSession(one.id, 'start')?.metadata).toMatchObject({ lastReason: 'restart' });
});

it('isolates players per session and prevents duplicate joins', async () => {
  const db = await openDatabase(':memory:'); clean.push(() => db.close()); const games = new GameRepository(db.client); games.createGame(game());
  const first = games.createSession({ gameId: 'arena', streamId: 'one' }); const second = games.createSession({ gameId: 'arena', streamId: 'two' });
  games.transitionSession(first.id, 'start'); games.transitionSession(second.id, 'start');
  expect(games.joinPlayer(first.id, { playerId: 'p1', metadata: { team: 'red' } })?.state).toBe('joined');
  expect(() => games.joinPlayer(first.id, { playerId: 'p1' })).toThrow('already joined');
  expect(games.joinPlayer(second.id, { playerId: 'p1' })?.sessionId).toBe(second.id);
  expect(games.leavePlayer(first.id, 'p1')?.state).toBe('left');
  expect(games.listPlayers(second.id, 10)?.items).toHaveLength(1);
});

it('protects Game Management APIs and returns stable validation and lifecycle errors', async () => {
  const app = await buildApp(config()); clean.push(() => app.close()); const auth = { authorization: 'Bearer test-token-with-more-than-32-characters' };
  expect((await app.inject('/api/v1/games')).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/api/v1/games', headers: auth, payload: { id: 'BAD', name: 'bad' } })).statusCode).toBe(400);
  const created = await app.inject({ method: 'POST', url: '/api/v1/games', headers: auth, payload: game() }); expect(created.statusCode).toBe(201);
  expect((await app.inject({ method: 'POST', url: '/api/v1/games', headers: auth, payload: game() })).statusCode).toBe(409);
  expect((await app.inject({ method: 'PUT', url: '/api/v1/games/arena/capabilities/add_score', headers: auth, payload: capability })).statusCode).toBe(200);
  expect((await app.inject({ method: 'PUT', url: '/api/v1/games/arena/capabilities/add_score', headers: auth, payload: { parameters: { x: { type: 'integer', min: 3, max: 2 } } } })).statusCode).toBe(400);
  const session = await app.inject({ method: 'POST', url: '/api/v1/game-sessions', headers: auth, payload: { gameId: 'arena', streamId: 'stream-api' } }); expect(session.statusCode).toBe(201); const id = session.json().id;
  expect((await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${id}/start`, headers: auth, payload: {} })).statusCode).toBe(200);
  expect((await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${id}/start`, headers: auth, payload: {} })).statusCode).toBe(409);
  expect((await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${id}/players`, headers: auth, payload: { playerId: 'p-api' } })).statusCode).toBe(201);
  expect((await app.inject({ method: 'POST', url: `/api/v1/game-sessions/${id}/players`, headers: auth, payload: { playerId: 'p-api' } })).statusCode).toBe(409);
  expect((await app.inject({ method: 'GET', url: `/api/v1/game-sessions/${id}/players`, headers: auth })).json().items).toHaveLength(1);
});
