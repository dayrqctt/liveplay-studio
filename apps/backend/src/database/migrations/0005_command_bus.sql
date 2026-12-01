-- The action outbox remains the single durable command source.  This table stores
-- delivery metadata only, avoiding a second copy of command payloads.
ALTER TABLE action_outbox ADD COLUMN target_game_id TEXT REFERENCES games(id);
ALTER TABLE action_outbox ADD COLUMN target_player_id TEXT;

CREATE TABLE game_credentials (
 id TEXT PRIMARY KEY NOT NULL,
 session_id TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 label TEXT NOT NULL DEFAULT '',
 expires_at INTEGER NOT NULL,
 revoked_at TEXT,
 created_at TEXT NOT NULL,
 last_used_at TEXT
);
CREATE INDEX game_credentials_session_active ON game_credentials(session_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE command_deliveries (
 command_id TEXT PRIMARY KEY NOT NULL REFERENCES action_outbox(id) ON DELETE CASCADE,
 game_id TEXT NOT NULL REFERENCES games(id),
 session_id TEXT NOT NULL REFERENCES game_sessions(id),
 player_id TEXT,
 status TEXT NOT NULL CHECK(status IN ('pending','dispatched','accepted','completed','failed','expired')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 last_error TEXT,
 dispatched_at TEXT,
 accepted_at TEXT,
 completed_at TEXT,
 updated_at TEXT NOT NULL
);
CREATE INDEX command_deliveries_work ON command_deliveries(status, next_attempt_at, expires_at);
CREATE INDEX command_deliveries_session ON command_deliveries(session_id, status, updated_at DESC);
