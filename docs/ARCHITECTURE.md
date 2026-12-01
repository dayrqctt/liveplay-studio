# Architecture

Fastify, Socket.IO and SQLite run in a single Node process on loopback. The shared package contains protocol types and runtime validation. Fastify owns shutdown. SQLite uses WAL on disk, foreign keys, a busy timeout, and versioned SQL migrations executed under BEGIN IMMEDIATE. Drizzle uses a local sqlite-proxy callback. The Event Engine uses synchronous parameterized statements for short transactions with no await inside the transaction.

Flow: authenticated HTTP or trusted in-process adapter → Zod normalizer → SQLite admission and deduplication → ordered worker → atomic gift accounting, trigger consumption ledger, cooldown/counter updates, action outbox inserts, and terminal event status → typed EventBus. A bounded in-process dispatcher consumes the committed outbox through an adapter. Monitoring projects lifecycle signals into a private Socket.IO room only after commit. See [Trigger Engine](TRIGGER_ENGINE.md) and [Action Outbox](ACTION_OUTBOX.md).

## Game Management

Phase 4 adds a separate Game Management module and additive migration. `games` stores owner-managed, enabled/disabled game metadata and bounded configuration; `game_capabilities` stores allowlisted action types with bounded primitive parameter declarations. These declarations are contracts for a later command bus, not executable code or untrusted JSON Schema.

`game_sessions` records a game/stream association and lifecycle: `created → active → stopped`, `active → recovering`, `stopped → recovering`, and `recovering → active|stopped`. SQLite enforces a partial unique index for `(game_id, stream_id)` in `active` or `recovering` state, preventing ambiguous future action routing. `game_session_players` isolates each player identity by session, preserving join/leave state. State changes and foreign keys are durable in the same local SQLite database; no Event Engine, Trigger Engine, outbox, Socket.IO protocol, or mock adapter behavior is changed.

The shared protocol exposes a read-only `GameIntegrationCatalog` lookup for a future Phase 5 command bus. It can locate an enabled active session only when the game declares the requested action. It does not deliver an action or claim an outbox row.
