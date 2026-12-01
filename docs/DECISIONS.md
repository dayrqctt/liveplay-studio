# Architecture decisions

| Decision | Rationale |
| --- | --- |
| Modular monolith | Keeps personal-use deployment simple while separating HTTP, realtime, protocol, database, event, and future adapter modules. |
| Fastify + Socket.IO | Fastify owns the secured HTTP lifecycle; Socket.IO provides private opt-in monitoring on the same loopback server. |
| SQLite + Drizzle | Local durable storage and typed access without a server dependency; `node:sqlite` plus a Drizzle sqlite-proxy avoids native addons on ARM64. |
| ARM64-compatible dependencies | The VPS is ARM64; no Redis, containers, or external native database driver is required. |
| Normalized shared protocol | Zod validates source inputs at the boundary; adapters can map sources without adding source-specific core branches. |
| Persistent event queue | Accepted work is committed before `202`; pending rows survive restarts and support bounded, per-partition ordering. |
| Atomic deduplication | `(source, stream, sourceEventId)` keys and the event row are committed together; duplicates return the original event ID. |
| Gift streak semantics | Store the maximum cumulative count, emit positive deltas, and retain closed streak tombstones through the deduplication horizon. |
| Single-owner security boundary | Bind only to `127.0.0.1`; bearer authentication protects REST and Socket.IO; payload persistence is minimized and logs redact credentials. |
| Phase 3 durable delivery | EventBus/Socket.IO are not durable consumers. Reliable action dispatch must add a persistent consumer position or transactional outbox before publication. |
| Trigger ledger and outbox | Rule consumption, counters, cooldowns, and commands are committed in the Event Engine transaction; a separate persistent outbox provides recovery and at-least-once dispatch. |
| Declarative rules | Conditions and action parameters are typed, field-allowlisted schemas. No user-supplied executable expression crosses the administration boundary. |
| Mock adapter first | Phase 3 validates command lifecycle without pretending to execute a game. A future adapter must honor action idempotency keys. |
