import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig } from '../src/config/env.js';
import { openDatabase } from '../src/database/database.js';
import { EventEngine } from '../src/modules/events/engine.js';
import { MockGameAdapter, PermanentActionError, type ActionDispatcher } from '../src/modules/triggers/adapter.js';
import { TriggerEngine } from '../src/modules/triggers/engine.js';
import { matchesCondition } from '../src/modules/triggers/conditions.js';
import { normalize } from '../src/modules/events/normalize.js';
import { buildApp } from '../src/app.js';

const clean: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (clean.length) await clean.pop()!(); });
const config = (extra: NodeJS.ProcessEnv = {}) => loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', LOG_LEVEL: 'silent', ...extra });
const input = (sourceEventId: string, count = 1, userId = 'u1') => ({ source: 'mock', streamId: 'stream', sourceEventId, userId, eventType: 'like' as const, payload: { count } });
async function setup(adapter: ActionDispatcher = new MockGameAdapter(), path = ':memory:', extra: NodeJS.ProcessEnv = {}) {
  const c = config({ DATABASE_PATH: path, ...extra }); const db = await openDatabase(path); const notices: string[] = [];
  const triggers = new TriggerEngine(db.client, c, (notice) => notices.push(notice.type), adapter);
  const events = new EventEngine(db.client, c, () => {}, undefined, triggers);
  clean.push(async () => { await events.close(); db.close(); });
  return { triggers, events, notices, db };
}
const sound = (name: string, extra = {}) => ({ name, eventType: 'like' as const, cooldown: {}, actions: [{ actionType: 'play_sound' as const, parameters: { soundId: 'ding' } }], ...extra });
const idle = async (events: EventEngine, triggers: TriggerEngine) => vi.waitFor(() => {
  expect(events.queue().depth).toBe(0);
  expect(triggers.stats().outbox.pending).toBe(0);
  expect(triggers.stats().outbox.processing).toBe(0);
});

it('validates allowlisted conditions and evaluates AND/OR with missing fields safely', () => {
  const event = normalize(input('n', 5), 4096);
  expect(matchesCondition({ operator: 'and', conditions: [{ field: 'payload.count', operator: 'greater_than', value: 2 }, { operator: 'or', conditions: [{ field: 'userId', operator: 'equals', value: 'u1' }, { field: 'source', operator: 'equals', value: 'other' }] }] }, event)).toBe(true);
  expect(matchesCondition({ field: 'payload.text', operator: 'contains', value: 'x' }, event)).toBe(false);
});

it('creates priority-ordered durable actions, observes cooldowns, and deduplicates events', async () => {
  const adapter = new MockGameAdapter(); const { triggers, events, notices } = await setup(adapter);
  const low = triggers.rules.create(sound('low', { priority: 1, cooldown: { globalMs: 10000 } }));
  const high = triggers.rules.create(sound('high', { priority: 9 }));
  const first = events.ingest(input('one')).eventId; events.ingest(input('one')); events.ingest(input('two'));
  await idle(events, triggers);
  expect(adapter.received.map((x) => x.ruleId)).toEqual([high.id, low.id, high.id]);
  expect(adapter.received.filter((x) => x.eventId === first)).toHaveLength(2);
  expect(notices).toContain('action.delivered');
  expect(triggers.stats().duplicates).toBe(0);
});

it('persists thresholds, supports multiple crossings, and keeps a remainder', async () => {
  const adapter = new MockGameAdapter(); const { triggers, events } = await setup(adapter);
  triggers.rules.create(sound('threshold', { threshold: { amount: 100, value: 'event_count', scope: 'stream', reset: 'subtract' } }));
  events.ingest(input('a', 250)); await idle(events, triggers);
  expect(adapter.received).toHaveLength(2);
  expect(events.ingest(input('b', 50)).duplicate).toBe(false); await idle(events, triggers);
  expect(adapter.received).toHaveLength(3);
});

it('uses gift delta or finalized total explicitly and does not reward duplicate streak reports', async () => {
  const adapter = new MockGameAdapter(); const { triggers, events } = await setup(adapter);
  triggers.rules.create({ name: 'delta', eventType: 'gift', cooldown: {}, threshold: { amount: 3, value: 'gift_delta', scope: 'user', reset: 'subtract' }, actions: [{ actionType: 'add_score', parameters: { amount: 1 } }] });
  triggers.rules.create({ name: 'final', eventType: 'gift', cooldown: {}, threshold: { amount: 5, value: 'gift_finalized_total', scope: 'user', reset: 'reset' }, actions: [{ actionType: 'add_score', parameters: { amount: 1 } }] });
  const gift = (sourceEventId: string, count: number, final: boolean) => ({ source: 'mock', streamId: 'stream', sourceEventId, userId: 'u1', eventType: 'gift' as const, payload: { mode: 'streak' as const, giftId: 'rose', streakId: 'combo', count, final } });
  events.ingest(gift('g1', 2, false)); events.ingest(gift('g2', 5, true)); events.ingest(gift('g3', 5, true));
  await idle(events, triggers); expect(adapter.received).toHaveLength(2);
});

it('evaluates finalized-streak-total rules when the Event Engine closes a timeout', async () => {
  const adapter = new MockGameAdapter(); const { triggers, events } = await setup(adapter, ':memory:', { STREAK_TIMEOUT_MS: '100' });
  triggers.rules.create({ name: 'timeout-final', eventType: 'gift', cooldown: {}, threshold: { amount: 5, value: 'gift_finalized_total', scope: 'user', reset: 'reset' }, actions: [{ actionType: 'add_score', parameters: { amount: 1 } }] });
  events.ingest({ source: 'mock', streamId: 'stream', sourceEventId: 'timeout-gift', userId: 'u1', eventType: 'gift', payload: { mode: 'streak', giftId: 'rose', streakId: 'timeout-combo', count: 5, final: false } });
  await vi.waitFor(() => expect(adapter.received).toHaveLength(1), { timeout: 1000 });
  expect(adapter.received[0]?.actionType).toBe('add_score');
});

it('archives, revisions and dry runs without creating counters or actions', async () => {
  const { triggers } = await setup(); const rule = triggers.rules.create(sound('editable'));
  expect(triggers.rules.update(rule.id, { enabled: false })?.revision).toBe(2);
  const event = normalize(input('dry'), 4096); expect(triggers.dryRun(event)).toEqual([]);
  expect(triggers.rules.archive(rule.id)).toBe(true); expect(triggers.rules.get(rule.id)).toBeUndefined();
});

it('protects Trigger Engine HTTP APIs and keeps dry-run isolated', async () => {
  const c = config({ API_TOKEN: 'test-token-with-more-than-32-characters' }); const app = await buildApp(c);
  clean.push(() => app.close()); const auth = { authorization: `Bearer ${c.API_TOKEN}` };
  expect((await app.inject('/api/v1/triggers')).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/api/v1/triggers', headers: auth, payload: { name: 'bad' } })).statusCode).toBe(400);
  const created = await app.inject({ method: 'POST', url: '/api/v1/triggers', headers: auth, payload: sound('http') });
  expect(created.statusCode).toBe(201); const rule = created.json();
  expect((await app.inject({ method: 'POST', url: '/api/v1/triggers/dry-run', headers: auth, payload: input('dry-http', 3) })).json()).toMatchObject({ dryRun: true, results: [{ ruleId: rule.id, matched: true }] });
  expect((await app.inject({ method: 'POST', url: '/api/v1/triggers/' + rule.id + '/enable', headers: auth, payload: { enabled: false } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'DELETE', url: '/api/v1/triggers/' + rule.id, headers: auth })).statusCode).toBe(204);
  expect((await app.inject({ url: '/api/v1/actions', headers: auth })).statusCode).toBe(200);
  expect((await app.inject({ url: '/api/v1/triggers/metrics', headers: auth })).statusCode).toBe(200);
});

it('recovers a processing outbox claim after restart and terminal failures support manual retry', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trigger-recovery-')); clean.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'trigger.sqlite'); const bad: ActionDispatcher = { deliver: async () => { throw new PermanentActionError('no game'); } };
  const first = await setup(bad, path); first.triggers.rules.create(sound('recover')); first.events.ingest(input('recover'));
  await vi.waitFor(() => expect(first.triggers.stats().failed).toBe(1)); const action = first.triggers.actions({ limit: 1 }).items[0]!.action.actionId;
  expect(first.triggers.retry(action)).toBe(true);
  await vi.waitFor(() => expect(first.triggers.stats().failed).toBe(2));
  first.db.client.prepare("UPDATE action_outbox SET status='processing' WHERE id=?").run(action);
  await first.events.close();
  const db = await openDatabase(path); const adapter = new MockGameAdapter(); const notices: string[] = []; const triggers = new TriggerEngine(db.client, config({ DATABASE_PATH: path }), (n) => notices.push(n.type), adapter); const events = new EventEngine(db.client, config({ DATABASE_PATH: path }), () => {}, undefined, triggers);
  clean.push(async () => { await events.close(); db.close(); });
  await vi.waitFor(() => expect(adapter.received).toHaveLength(1)); expect(triggers.action(action)?.status).toBe('delivered');
});
