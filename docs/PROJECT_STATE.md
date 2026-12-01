# Project state

## Completed

- Phase 1 — Backend Foundation: complete (`edd5ce4`).
- Phase 2 — Event Engine: complete (`11ce737`).
- Phase 3 — Trigger Engine: complete (`76cc0bc`).
- Phase 4 — Game Management: complete (`b33f88a`).
- Phase 5 — Command Bus and Game SDK: complete (`06141ec`).
- Phase 6 — Event Simulator: complete (`90a7b07`).
- Phase 7 — TikTok LIVE Integration: implemented and verified locally with fixtures.

- Phase 8 — Production deployment preparation: complete. Installation and activation await separate approval.

- Phase 9 — Frontend and Control Dashboard: complete.

- Phase 10 — Interactive Game Development: complete (Signal Catch).

## Current implementation

The loopback-only backend accepts authenticated normalized events. SQLite persists admission, event ordering, gift streaks, trigger rules, processing consumption, thresholds/cooldowns, action outbox state, game metadata/sessions/players, hashed scoped credentials, command delivery metadata, and simulation run metadata. Targeted actions move from the existing outbox through a private authenticated game Socket.IO namespace to the reusable TypeScript SDK; untargeted legacy rules retain the mock adapter.

Phase 6 adds deterministic scenario generation, stored-event replay and bounded load runs through `/api/v1/simulator`. Simulated events travel the ordinary ingestion path, so they share validation, admission, deduplication, partitioning, the trigger ledger, the outbox and command delivery with real traffic. One run executes per process, applies queue backpressure, is cancellable, and stores only orchestration metadata in `simulation_runs`.

Phase 7 adds an opt-in TikTok LIVE source with a replaceable adapter, authenticated connection management, bounded input buffering and retries, and private monitoring. The manager normalizes into `EventEngine.ingest`. Migration `0007_tiktok_connections` keeps owner configuration and lifecycle metadata. Interrupted connections are marked stopped at restart.

Phase 9 serves the private operator workflow at `/studio` on the existing loopback listener. It covers readiness, event history, rule toggles, session start/stop, scenario preview/submission and TikTok connection management through the existing owner API.

Phase 10 adds Signal Catch at `/studio/signal-catch`, a solo-capable timed browser game with scoped audience commands for score and bonus drops. The demo setup registers an isolated simulator stream and uses the existing Game SDK and command gateway.

## Stack and verification

Node.js 26, TypeScript, Fastify, Socket.IO, SQLite (`node:sqlite`), Drizzle sqlite-proxy, Zod, Pino, Vitest, npm workspaces. Phase 6 verification passed: `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` (50 passed, 0 failed). Tests cover deterministic generation, preview without persistence, scenario submission, paced load with intentional duplicates, replay with and without the deduplication horizon, cancellation, bounds, auth, disabled configuration and shutdown recovery.

Phase 7 passed typecheck, lint, build and all 65 tests across seven files. The fixture benchmark processed 2,000 of 2,400 received messages, with 200 duplicates, 200 rejects and no drops. The production-build smoke passed on loopback port 8787 with TikTok outbound access disabled. [Benchmark](PERFORMANCE.md) · [TikTok integration](TIKTOK_INTEGRATION.md)

Phase 8 verified the unit template with `systemd-analyze verify` (the host reported warnings for unrelated installed units), plus a disk-backed loopback production smoke before and after a WAL-safe snapshot/restore. The restore preserved the committed fixture and all seven migrations. Typecheck, lint, build and all 65 tests passed at the Phase 7 checkpoint.

Phase 9 passed typecheck, lint, build and all 65 tests. A headless Chromium smoke used a test instance and checked owner auth and lock, keyboard navigation, trigger/session controls, simulator preview/submission, event rendering, disabled TikTok and widths 320–1280 px.

Phase 10 passed typecheck, lint, build and all 68 tests. Headless Chromium verified keyboard play, setup reuse, scoped audience connection, a simulated like changing score, a deduplicated gift queuing a bonus, both completed command acknowledgements, disconnect, and solo reload.

Euler hosted WebSocket and room-scoped audience lane commands are available as an opt-in follow-up. Local fixtures exercise the provider-to-game path. A real provider test requires an authorized Euler API key and an active stream.

## Limitations and pending work

Process counters and Socket.IO notices are observational and reset/no-replay on restart. Command delivery is at-least-once, not exactly-once external execution. The SDK's default memory deduplication is lost after a client restart; games needing cross-restart protection must supply a persistent store. Simulation runs execute in-process rather than from a durable queue, so a run is not resumed after a restart: interrupted rows are marked failed. Simulated gift streaks that are left open remain open until the normal streak timeout finalizes them. The unofficial TikTok adapter is disabled by default. Real LIVE transport and upstream replay remain unverified. Installed-service operation and sustained production load remain outstanding.
