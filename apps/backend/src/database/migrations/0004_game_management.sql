CREATE TABLE games (
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 version TEXT NOT NULL,
 protocol_version TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 configuration TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX games_name_unique ON games(name);

CREATE TABLE game_capabilities (
 game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
 action_type TEXT NOT NULL,
 parameter_schema TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(game_id, action_type)
) WITHOUT ROWID;

CREATE TABLE game_sessions (
 id TEXT PRIMARY KEY NOT NULL,
 game_id TEXT NOT NULL REFERENCES games(id),
 stream_id TEXT NOT NULL,
 configuration TEXT NOT NULL DEFAULT '{}',
 metadata TEXT NOT NULL DEFAULT '{}',
 state TEXT NOT NULL CHECK(state IN ('created','active','recovering','stopped')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 started_at TEXT,
 stopped_at TEXT,
 recovered_at TEXT
);
CREATE INDEX game_sessions_game_created ON game_sessions(game_id, created_at DESC);
CREATE INDEX game_sessions_stream_state ON game_sessions(stream_id, state);
CREATE UNIQUE INDEX game_sessions_active_route ON game_sessions(game_id, stream_id) WHERE state IN ('active','recovering');

CREATE TABLE game_session_players (
 session_id TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 player_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('joined','left')),
 metadata TEXT NOT NULL DEFAULT '{}',
 joined_at TEXT NOT NULL,
 left_at TEXT,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(session_id, player_id)
) WITHOUT ROWID;
CREATE INDEX game_session_players_session_state ON game_session_players(session_id, state);
