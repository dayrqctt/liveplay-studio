CREATE TABLE tiktok_connections (
 id TEXT PRIMARY KEY NOT NULL,
 username TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('idle','connecting','connected','reconnecting','offline','failed','stopping','stopped')),
 room_id TEXT,
 stream_state TEXT NOT NULL DEFAULT 'unknown' CHECK(stream_state IN ('unknown','live','ended')),
 last_error TEXT,
 reconnect_attempts INTEGER NOT NULL DEFAULT 0 CHECK(reconnect_attempts >= 0),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
