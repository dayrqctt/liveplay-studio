# Handoff

## Milestone

Phase 4 Game Management is complete and checkpointed. Do not start Phase 5 without owner approval.

## Proposed next milestone

Phase 5 Command Bus and Game SDK: bind a committed outbox action to a specific active game session, then add authenticated delivery, acknowledgements, bounded retry/recovery, and an SDK. Preserve stable action IDs/idempotency keys and do not replace the Phase 3 mock adapter without an approved migration path.

## Start a fresh session

Read `AGENTS.md`, `PROJECT_STATE.md`, this file, `README.md`, and `docs/ROADMAP.md`. For future command delivery also read `EVENT_ENGINE.md`, `EVENT_PROTOCOL.md`, `GIFT_STREAKS.md`, `TRIGGER_ENGINE.md`, `ACTION_OUTBOX.md`, `API.md`, and `ARCHITECTURE.md`. Inspect `git status`, then target game-management, event/trigger, and migration modules only as required.

## Required validation

Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` for application changes. Phase 4 ran all four successfully (39 tests). Use isolated temporary SQLite files for any benchmark; do not use production SQLite files.

## Blockers

No Phase 4 technical blocker is known after verification. The next boundary is owner approval for Phase 5.
