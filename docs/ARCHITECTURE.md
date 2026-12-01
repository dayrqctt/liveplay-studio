# Architecture

Fastify, Socket.IO and SQLite run in a single Node process on loopback. The shared package contains protocol types and runtime validation. Fastify owns shutdown. SQLite uses WAL on disk, foreign keys, a busy timeout, and versioned SQL migrations executed under BEGIN IMMEDIATE. Drizzle uses a local sqlite-proxy callback. The Event Engine uses synchronous parameterized statements for short transactions with no await inside the transaction.

Flow: authenticated HTTP or trusted in-process adapter → Zod normalizer → SQLite admission and deduplication → ordered worker → atomic gift accounting, trigger consumption ledger, cooldown/counter updates, action outbox inserts, and terminal event status → typed EventBus. A bounded in-process dispatcher consumes the committed outbox through an adapter. Monitoring projects lifecycle signals into a private Socket.IO room only after commit. See [Trigger Engine](TRIGGER_ENGINE.md) and [Action Outbox](ACTION_OUTBOX.md).
