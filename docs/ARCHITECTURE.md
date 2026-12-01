# Architecture

Fastify, Socket.IO and SQLite run in a single Node process on loopback. The shared package contains protocol types and runtime validation. Fastify owns shutdown. SQLite uses WAL on disk, foreign keys, a busy timeout, and versioned SQL migrations executed under BEGIN IMMEDIATE. Drizzle uses a local sqlite-proxy callback. The Event Engine uses synchronous parameterized statements for short transactions with no await inside the transaction.

Flow: authenticated HTTP or trusted in-process adapter → Zod normalizer → SQLite admission and deduplication → ordered worker → atomic gift accounting and terminal status → typed EventBus. Monitoring projects lifecycle signals into a private Socket.IO room. Phase 3 consumers can subscribe to normalized results and gift finalizations. Details are in [Event Engine](EVENT_ENGINE.md).
