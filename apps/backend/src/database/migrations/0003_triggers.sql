CREATE TABLE trigger_rules (
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 priority INTEGER NOT NULL DEFAULT 0,
 event_type TEXT NOT NULL,
 stream_id TEXT,
 conditions TEXT,
 cooldown TEXT NOT NULL,
 threshold_config TEXT,
 actions TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 archived_at TEXT
);
CREATE UNIQUE INDEX trigger_rules_active_name ON trigger_rules(name) WHERE archived_at IS NULL;
CREATE INDEX trigger_rules_match ON trigger_rules(event_type, enabled, priority DESC) WHERE archived_at IS NULL;

-- A completion row and action unique keys make replay after a crash a no-op.
CREATE TABLE trigger_event_consumption (
 event_id TEXT NOT NULL,
 phase TEXT NOT NULL CHECK(phase IN ('event','finalized')),
 consumed_at TEXT NOT NULL,
 PRIMARY KEY(event_id, phase)
) WITHOUT ROWID;
CREATE TABLE trigger_counters (
 rule_id TEXT NOT NULL REFERENCES trigger_rules(id),
 scope_key TEXT NOT NULL,
 value INTEGER NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(rule_id, scope_key)
) WITHOUT ROWID;
CREATE TABLE trigger_cooldowns (
 rule_id TEXT NOT NULL REFERENCES trigger_rules(id),
 scope_kind TEXT NOT NULL CHECK(scope_kind IN ('global','stream','user')),
 scope_key TEXT NOT NULL,
 until_ms INTEGER NOT NULL,
 PRIMARY KEY(rule_id, scope_kind, scope_key)
) WITHOUT ROWID;
CREATE INDEX trigger_cooldown_expiry ON trigger_cooldowns(until_ms);
CREATE TABLE action_outbox (
 id TEXT PRIMARY KEY NOT NULL,
 idempotency_key TEXT NOT NULL UNIQUE,
 event_id TEXT NOT NULL,
 rule_id TEXT NOT NULL REFERENCES trigger_rules(id),
 rule_revision INTEGER NOT NULL,
 stream_id TEXT NOT NULL,
 action_type TEXT NOT NULL,
 parameters TEXT NOT NULL,
 created_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','delivered','failed')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL,
 last_error TEXT,
 delivered_at TEXT
);
CREATE INDEX action_outbox_work ON action_outbox(status, next_attempt_at, created_at);
CREATE INDEX action_outbox_event ON action_outbox(event_id, created_at);
