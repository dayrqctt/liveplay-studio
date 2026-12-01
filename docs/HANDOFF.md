# Handoff

## Milestone

Phase 5 Command Bus and Game SDK is complete and checkpointed. Do not start Phase 6 without owner approval.

## Proposed next milestone

Phase 6 Event Simulator: add simulated interactions, replay, and bounded load testing. Preserve Phase 5's single outbox, stable IDs/idempotency keys and no-public-binding restrictions.

## Start a fresh session

Read `AGENTS.md`, `PROJECT_STATE.md`, this file, `README.md`, and `docs/ROADMAP.md`. For simulator work also read `EVENT_ENGINE.md`, `EVENT_PROTOCOL.md`, `GIFT_STREAKS.md`, `TRIGGER_ENGINE.md`, `ACTION_OUTBOX.md`, `GAME_SDK.md`, `API.md`, and `ARCHITECTURE.md`. Inspect `git status`, then target event/trigger and command modules only as required.

## Required validation

Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` for application changes. Phase 5 ran all four successfully (41 tests). Use isolated temporary SQLite files for any benchmark; do not use production SQLite files.

## Blockers

No Phase 4 technical blocker is known after verification. The next boundary is owner approval for Phase 5.
