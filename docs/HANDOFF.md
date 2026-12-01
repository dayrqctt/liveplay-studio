# Handoff

## Milestone

Phase 2 Event Engine is checkpointed. Phase 3 has not started and needs explicit owner approval.

## Proposed next milestone

Phase 3 Trigger Engine: gift-to-action mapping, rules, cooldowns, priorities, and dispatch design. First decide the durable consumer-position or transactional-outbox approach; do not rely on EventBus or Socket.IO delivery for actions.

## Start a fresh session

Read `AGENTS.md`, `PROJECT_STATE.md`, this file, `README.md`, and `docs/ROADMAP.md`. Before changing event behavior, also read `EVENT_ENGINE.md`, `EVENT_PROTOCOL.md`, and `GIFT_STREAKS.md`. Inspect `git status`, then only task-relevant modules—primarily `apps/backend/src/modules/events/`, `apps/backend/src/routes/events.ts`, `packages/shared-protocol/src/events.ts`, and migration files.

## Required validation

Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` for application changes. Use isolated databases for any benchmark; do not use production SQLite files or start Phase 3 without approval.

## Blockers

No Phase 2 technical blocker is known. Phase 3 is blocked by owner approval and the durable action-publication design decision.
