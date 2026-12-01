# Handoff

## Milestone

Phase 3 Trigger Engine is complete and checkpointed. Do not start Phase 4 without owner approval.

## Proposed next milestone

Phase 4 Game Management: design a game registry/session/capability model around the versioned action protocol. Keep real adapters out of scope until separately approved.

## Start a fresh session

Read `AGENTS.md`, `PROJECT_STATE.md`, this file, `README.md`, and `docs/ROADMAP.md`. For event/trigger work also read `EVENT_ENGINE.md`, `EVENT_PROTOCOL.md`, `GIFT_STREAKS.md`, `TRIGGER_ENGINE.md`, and `ACTION_OUTBOX.md`. Inspect `git status`, then target event/trigger modules and migrations only.

## Required validation

Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` for application changes. Phase 3 ran all four successfully (34 tests). The Phase 3 benchmark used isolated temporary SQLite files at 10/50/100 offered events per second; do not use production SQLite files.

## Blockers

No Phase 3 technical blocker is known after verification. The next boundary is owner approval for Phase 4.
