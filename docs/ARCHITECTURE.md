# Architecture

Fastify, Socket.IO and SQLite run in a single Node process on loopback. The shared package contains protocol types and runtime validation. Fastify owns shutdown. SQLite uses WAL on disk, foreign keys, a busy timeout, and versioned SQL migrations executed under BEGIN IMMEDIATE. Drizzle uses a local sqlite-proxy callback. The Event Engine uses synchronous parameterized statements for short transactions with no await inside the transaction.

Flow: authenticated HTTP or trusted in-process adapter → Zod normalizer → SQLite admission and deduplication → ordered worker → atomic gift accounting, trigger consumption ledger, cooldown/counter updates, action outbox inserts, and terminal event status → typed EventBus. A bounded in-process dispatcher consumes the committed outbox through an adapter. Monitoring projects lifecycle signals into a private Socket.IO room only after commit. See [Trigger Engine](TRIGGER_ENGINE.md) and [Action Outbox](ACTION_OUTBOX.md).

## Game Management

Phase 4 adds a separate Game Management module and additive migration. `games` stores owner-managed, enabled/disabled game metadata and bounded configuration; `game_capabilities` stores allowlisted action types with bounded primitive parameter declarations. These declarations are contracts for a later command bus, not executable code or untrusted JSON Schema.

`game_sessions` records a game/stream association and lifecycle: `created → active → stopped`, `active → recovering`, `stopped → recovering`, and `recovering → active|stopped`. SQLite enforces a partial unique index for `(game_id, stream_id)` in `active` or `recovering` state, preventing ambiguous future action routing. `game_session_players` isolates each player identity by session, preserving join/leave state. State changes and foreign keys are durable in the same local SQLite database; no Event Engine, Trigger Engine, outbox, Socket.IO protocol, or mock adapter behavior is changed.

The shared protocol exposes a read-only `GameIntegrationCatalog` lookup used by the Phase 5 command bus. It locates an enabled active session only when the game declares the requested action.

## Phase 5 Command Bus

`action_outbox` remains the only durable command queue. Targeted trigger actions persist `target_game_id` and optional `target_player_id` in the same Event Engine transaction that records trigger consumption. The Command Bus deterministically selects the enabled active `(game, stream, capability)` session, validates the stored bounded capability contract and player membership, and records only delivery metadata in `command_deliveries`; it does not duplicate command payloads.

The private `/game` namespace authenticates a hashed, session-scoped credential and checks game/protocol version before registering the connection. The bus emits a strict versioned envelope directly to the authorized session socket. `accepted` records receipt; only `completed` records execution success. Timeout/offline conditions return work to the existing outbox retry policy. Startup turns interrupted outbox claims back to pending; delivery metadata preserves command ID, idempotency key, expiry, attempts and terminal result across reopen. No external execution is exactly-once.

## Phase 6 Event Simulator

`modules/simulator` is an orchestration layer, not a second ingestion path. `generator.ts` holds pure deterministic functions (`SimulationRandom`, `EventFactory`, `scenarioEvents`) and produces protocol-valid source events; `runner.ts` submits them through `EventEngine.ingest`. Simulated work therefore shares validation, admission, deduplication, partitioning, the trigger ledger and the transactional outbox with a real source, and simulated commands travel the unchanged Phase 5 outbox and `/game` path.

`simulation_runs` stores orchestration metadata only: kind, state, counters, timings, the accepted request and stream IDs. Event envelopes and command payloads are never duplicated, and runs are never joined into event processing. One run executes per process; queue headroom is awaited so a run applies backpressure instead of overflowing admission. Shutdown cancels the active run and marks stale rows `failed`, so no run claims activity after a restart.

## Phase 7 TikTok LIVE source

The replaceable adapter implements `LiveConnector`. The manager owns one lifecycle, retry budget and FIFO per registered connection. It emits only validated protocol-shaped input into `EventEngine.ingest`. The Event Engine retains admission, stream partition ordering, durable deduplication and gift accounting. Existing trigger evaluation, transactional outbox and command routing deliver actions to the Game SDK.

Migration `0007_tiktok_connections` adds configuration and safe lifecycle metadata. The connection manager reconciles stale states on startup and closes upstream connections before the Event Engine and SQLite shut down. It publishes process-local notifications through the existing EventBus to the private Socket.IO monitor. [TikTok operation and limitations](TIKTOK_INTEGRATION.md)

## Operator dashboard

Fastify serves a fixed set of same-origin assets at `/studio`. The shell uses existing HTTPS-compatible REST contracts and page-memory bearer authentication, with no new API, database schema, listener or browser storage. The browser renders untrusted values as text. The dashboard serves from the checked-out application distribution, which includes the static HTML and CSS sources alongside the compiled backend.

## Signal Catch

The game is a same-origin browser client with a deterministic round model. It uses the shared Game SDK and the existing scoped `/game` connection, so audience events follow the normal ingestion, trigger, outbox and command acknowledgement flow. The browser bundle is built from the same SDK as other clients. The game is independent of the backend event engine and stores its round state in tab memory.
