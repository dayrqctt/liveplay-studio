# Architecture

Phase 1 is a single Node.js modular monolith. Fastify owns HTTP routes and lifecycle; Socket.IO shares its HTTP server. The `@liveplay/shared-protocol` workspace contains protocol types and Zod schemas without backend dependencies. Configuration is validated once at startup. SQLite uses Node 26's built-in `node:sqlite` driver with Drizzle's node-sqlite adapter, avoiding third-party native addons on ARM64.

The database currently has only migration bookkeeping and `server_metadata`; future gameplay tables are intentionally deferred. Startup enables foreign keys, a busy timeout, and WAL for file-backed databases. Migration SQL is versioned in the database bootstrap, idempotently applied within a transaction; the matching SQL artifact is kept in `apps/backend/src/database/migrations` for review.

The current realtime handshake authenticates a bearer token in Socket.IO auth and validates the protocol handshake. The server emits a versioned welcome and acknowledges heartbeat messages. No game engine, TikTok connector, event queue, or command routing exists yet.

The application defaults to `127.0.0.1:8787`. HTTP health and readiness routes reveal only basic status. Admin status/metrics require a bearer token. Swagger UI is disabled unless `DOCS_ENABLED=true`.
