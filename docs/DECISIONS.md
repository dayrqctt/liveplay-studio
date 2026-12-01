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
| Declarative Game Management | Game metadata, configuration, and capabilities are persisted with strict bounded Zod contracts. Capability parameter declarations are primitive allowlists, not executable code or arbitrary JSON Schema. |
| Isolated session ownership | A partial SQLite unique index permits at most one `active` or `recovering` session for a `(game_id, stream_id)` pair, preventing ambiguous future routing. Player identity is unique per session, not globally. |
| Phase 5 boundary | The shared catalog can only locate an enabled active session whose game declares an action. It never sends a command, claims the outbox, authenticates a game client, or acknowledges execution. |
| Single outbox command bus | `action_outbox` remains the only durable payload queue; `command_deliveries` stores only target, attempts and acknowledgement metadata. |
| Scoped game credentials | Random 256-bit bearer credentials are SHA-256 hashed at rest, session-bound, expiring and revocable; games never receive the owner token. |
| At-least-once execution acknowledgement | `accepted` records receipt, while `completed` is only recorded after the game handler reports success. Stable command IDs/idempotency keys survive retry and restart. |
| Simulator as an orchestration layer | Phase 6 submits only through `EventEngine.ingest`, so simulated traffic cannot diverge from real traffic semantics. No direct table writes, no synthetic bypass, no second queue. |
| Metadata-only simulation runs | `simulation_runs` stores kind, state, counters, timing and the accepted request. Event envelopes and command payloads are never copied, keeping `events` and `action_outbox` the single sources of truth. |
| Deterministic seeded generation | A mulberry32 seed makes previews match runs and makes load tests reproducible; no `Math.random` in the simulator. |
| One active run per process | Prevents self-inflicted admission pressure and keeps counters interpretable. Extra starts return `409`. |
| Bounded simulation with backpressure | Queue-headroom waiting plus explicit event and rate limits turn overload into an explicit `400` instead of an uninterpretable flood of `503`. |
| Replaceable TikTok adapter | Keep the optional unofficial Webcast dependency behind a small source interface. Use one public lookup and stop on access restrictions. |
| Single admission pipeline | The bounded ingress FIFO retries only temporary queue pressure. SQLite admission, deduplication, gift accounting and the outbox remain in the existing modules. |
| Explicit connection recovery | Retry budgets apply per manual session. A restart marks interrupted rows stopped and leaves new outbound connections to the owner. |
| Deployment preparation stays in the repository | Reviewable systemd and recovery artifacts come before host activation. SQLite online backup captures committed WAL contents and publishes a verified snapshot to a fresh path. |
| Same-origin owner dashboard | Reuse the existing loopback listener and bearer-authenticated REST APIs. Keep owner tokens in tab memory and clear dashboard data on lock. |
| Signal Catch is a regular game client | Keep timed play and scoring in the browser. Route audience commands through the same scoped SDK, capability declarations and outbox as other games. Keep demo triggers on their own stream. |
