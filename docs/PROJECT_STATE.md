# Project state

## Completed

- Phase 1 — Backend Foundation: complete (`edd5ce4`).
- Phase 2 — Event Engine: complete (`11ce737`).
- Phase 3 — Trigger Engine: complete (`76cc0bc`).
- Phase 4 — Game Management: complete (`b33f88a`).
- Phase 5 — Command Bus and Game SDK: complete (`06141ec`).
- Phase 6 — Event Simulator: complete (checkpoint recorded after this update).

## Current implementation

The loopback-only backend accepts authenticated normalized events. SQLite persists admission, event ordering, gift streaks, trigger rules, processing consumption, thresholds/cooldowns, action outbox state, game metadata/sessions/players, hashed scoped credentials, command delivery metadata, and simulation run metadata. Targeted actions move from the existing outbox through a private authenticated game Socket.IO namespace to the reusable TypeScript SDK; untargeted legacy rules retain the mock adapter.

Phase 6 adds deterministic scenario generation, stored-event replay and bounded load runs through `/api/v1/simulator`. Simulated events travel the ordinary ingestion path, so they share validation, admission, deduplication, partitioning, the trigger ledger, the outbox and command delivery with real traffic. One run executes per process, applies queue backpressure, is cancellable, and stores only orchestration metadata in `simulation_runs`.

## Stack and verification

Node.js 26, TypeScript, Fastify, Socket.IO, SQLite (`node:sqlite`), Drizzle sqlite-proxy, Zod, Pino, Vitest, npm workspaces. Phase 6 verification passed: `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` (50 passed, 0 failed). Tests cover deterministic generation, preview without persistence, scenario submission, paced load with intentional duplicates, replay with and without the deduplication horizon, cancellation, bounds, auth, disabled configuration and shutdown recovery.

## Limitations and pending work

Process counters and Socket.IO notices are observational and reset/no-replay on restart. Command delivery is at-least-once, not exactly-once external execution. The SDK's default memory deduplication is lost after a client restart; games needing cross-restart protection must supply a persistent store. Simulation runs execute in-process rather than from a durable queue, so a run is not resumed after a restart: interrupted rows are marked failed. Simulated gift streaks that are left open remain open until the normal streak timeout finalizes them. No TikTok connector, frontend, public binding, or production deployment exists. Phase 7 requires owner approval.
