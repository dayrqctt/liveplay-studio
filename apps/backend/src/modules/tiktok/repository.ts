import type { DatabaseSync } from 'node:sqlite';
import type { ConnectorErrorCode, ConnectorState } from '@liveplay/shared-protocol';

export type StreamState = 'unknown' | 'live' | 'ended';
export interface TikTokConnection {
  id: string;
  username: string;
  state: ConnectorState;
  roomId: string | null;
  streamState: StreamState;
  lastError: ConnectorErrorCode | null;
  reconnectAttempts: number;
  createdAt: string;
  updatedAt: string;
}

const columns = `id, username, state, room_id AS roomId, stream_state AS streamState,
  last_error AS lastError, reconnect_attempts AS reconnectAttempts, created_at AS createdAt,
  updated_at AS updatedAt`;

export class ConnectionRepository {
  constructor(private readonly db: DatabaseSync) {
    db.prepare(
      `UPDATE tiktok_connections SET state='stopped', stream_state='unknown',
      last_error='process_restart', updated_at=? WHERE state IN ('connecting','connected','reconnecting','stopping')`,
    ).run(new Date().toISOString());
  }

  list(): TikTokConnection[] {
    return this.db
      .prepare(`SELECT ${columns} FROM tiktok_connections ORDER BY created_at, id`)
      .all() as unknown as TikTokConnection[];
  }

  get(id: string): TikTokConnection | undefined {
    return this.db
      .prepare(`SELECT ${columns} FROM tiktok_connections WHERE id=?`)
      .get(id) as unknown as TikTokConnection | undefined;
  }

  create(username: string): TikTokConnection {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO tiktok_connections(id, username, state, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
      )
      .run(id, username, now, now);
    return this.get(id)!;
  }

  save(row: TikTokConnection): void {
    row.updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE tiktok_connections SET state=?, room_id=?, stream_state=?, last_error=?,
      reconnect_attempts=?, updated_at=? WHERE id=?`,
      )
      .run(
        row.state,
        row.roomId,
        row.streamState,
        row.lastError,
        row.reconnectAttempts,
        row.updatedAt,
        row.id,
      );
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM tiktok_connections WHERE id=?').run(id);
  }
}
