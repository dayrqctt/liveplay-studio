import type { DatabaseSync } from 'node:sqlite';
import type { NormalizedEvent } from '@liveplay/shared-protocol';
import type { GiftResult } from './bus.js';
import type { AppConfig } from '../../config/env.js';
export function giftResult(
  db: DatabaseSync,
  c: AppConfig,
  e: Extract<NormalizedEvent, { eventType: 'gift' }>,
): GiftResult {
  const g = e.payload;
  if (g.mode === 'single')
    return { delta: g.count, total: g.count, finalized: true, reason: 'single' };
  const key = JSON.stringify([e.source, e.streamId, e.userId, g.giftId, g.streakId]);
  const previous = db.prepare('SELECT total,closed FROM gift_streaks WHERE key=?').get(key);
  const prior = Number(previous?.['total'] ?? 0);
  if (previous?.['closed'] || (previous && !g.final && g.count <= prior))
    return { delta: 0, total: prior, finalized: false };
  if (
    !previous &&
    Number(db.prepare('SELECT count(*) AS n FROM gift_streaks').get()?.['n']) >= c.STREAK_CAPACITY
  )
    throw new Error('STREAK_CAPACITY');
  const total = Math.max(g.count, prior);
  db.prepare(
    'INSERT INTO gift_streaks VALUES(?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET total=excluded.total, closed=excluded.closed, deadline=excluded.deadline,last_id=excluded.last_id',
  ).run(
    key,
    e.source,
    e.streamId,
    total,
    Number(g.final),
    Date.parse(e.receivedAt) + c.STREAK_TIMEOUT_MS,
    e.eventId,
  );
  return {
    delta: total - prior,
    total,
    finalized: g.final,
    ...(g.final ? { reason: 'source' as const } : {}),
  };
}
