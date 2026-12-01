-- Phase 6 simulation runs. This stores orchestration metadata only: accepted events
-- remain in `events` and commands remain in `action_outbox`. No simulated input is
-- stored twice, and deleting a run never removes event or command history.
CREATE TABLE simulation_runs (
 id TEXT PRIMARY KEY NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('scenario','load','replay')),
 state TEXT NOT NULL CHECK(state IN ('queued','running','completed','failed','cancelled')),
 request TEXT NOT NULL,
 seed INTEGER,
 source TEXT NOT NULL DEFAULT 'simulator',
 streams TEXT NOT NULL,
 total INTEGER NOT NULL DEFAULT 0,
 submitted INTEGER NOT NULL DEFAULT 0,
 accepted INTEGER NOT NULL DEFAULT 0,
 duplicates INTEGER NOT NULL DEFAULT 0,
 rejected INTEGER NOT NULL DEFAULT 0,
 failed INTEGER NOT NULL DEFAULT 0,
 skipped INTEGER NOT NULL DEFAULT 0,
 duration_ms INTEGER,
 error TEXT,
 created_at TEXT NOT NULL,
 started_at TEXT,
 finished_at TEXT
);
CREATE INDEX simulation_runs_recent ON simulation_runs(created_at DESC);
