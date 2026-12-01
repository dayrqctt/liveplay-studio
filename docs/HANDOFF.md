# Handoff

## Phase 7 baseline

Phase 7 adds the optional TikTok LIVE connector with authenticated management, bounded ingress and reconnect, and persistent lifecycle metadata. Read [TikTok integration](TIKTOK_INTEGRATION.md) before enabling it. Phase 6 is checkpointed at `90a7b07`.

## Start a fresh session

Read `AGENTS.md`, `PROJECT_STATE.md`, this file, the README and the roadmap, then inspect Git status. When working on TikTok event processing, read `TIKTOK_INTEGRATION.md`, `EVENT_PROTOCOL.md`, `EVENT_ENGINE.md`, `GIFT_STREAKS.md`, `TRIGGER_ENGINE.md`, `ACTION_OUTBOX.md`, `GAME_SDK.md`, `API.md`, and `ARCHITECTURE.md` as needed.

## Verification

Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` for application changes. The final suite passed all 65 tests. The TikTok tests cover mapping, lifecycle, backpressure, protected API and monitor access, migration and end-to-end mock delivery to the Game SDK. Use `node scripts/tiktok-benchmark.mjs` after building for the bounded fixture check. The production-build smoke used loopback port 8787 and in-memory SQLite. Real LIVE testing awaits an authorized stream supplied by the owner.

## Phase 8 and next work

Phase 8 prepared the unit template, loopback runbook and online snapshot tool. The isolated disk-backed smoke and restore passed on the VPS. Read [Deployment](DEPLOYMENT.md) before any rollout. Installation and remote exposure require separate owner approval.

Phase 9 added the operator dashboard at `/studio`. Start with `/studio` and the owner token. Chromium tested the workflow against isolated fixture data. Phase 10 added [Signal Catch](SIGNAL_CATCH.md) at `/studio/signal-catch`. Build with `npm run build` and run the documented simulator demo on an isolated loopback instance. Final verification passed all 68 tests and the scoped SDK browser workflow. The real TikTok LIVE smoke remains outstanding.
