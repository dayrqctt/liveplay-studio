# Handoff

## Milestone

Phase 6 Event Simulator is complete and checkpointed. Do not start Phase 7 without owner approval.

## Proposed next milestone

Phase 7 TikTok LIVE Integration: connector adapter, lifecycle/reconnect/error handling, normalization, compliance and documented connector limitations. Preserve the loopback-only binding, the single outbox, stable idempotency keys, and the simulator's bounded-run pattern when generating connector test load.

## Start a fresh session

Read `AGENTS.md`, `PROJECT_STATE.md`, this file, `README.md`, and `docs/ROADMAP.md`. For connector work also read `EVENT_PROTOCOL.md`, `EVENT_ENGINE.md`, `GIFT_STREAKS.md`, `TRIGGER_ENGINE.md`, `ACTION_OUTBOX.md`, `GAME_SDK.md`, `SIMULATOR.md`, `API.md`, and `ARCHITECTURE.md`. Inspect `git status`, then target the connector, event and protocol modules only as required.

## Required validation

Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` for application changes. Phase 6 ran all four successfully (50 tests). Use isolated temporary SQLite files for any benchmark; do not use production SQLite files. `node scripts/simulator-load.mjs` is the bounded local load check.

## Blockers

No Phase 6 technical blocker is known after verification. The next boundary is owner approval for Phase 7.
