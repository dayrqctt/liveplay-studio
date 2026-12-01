# Roadmap

- **Phase 1 — Backend Foundation (complete):** validated config, HTTP/realtime foundation, SQLite migrations, auth, shared protocol, docs, and tests.
- **Phase 2 — Event Engine (implemented):** event normalization, bounded queue, deduplication, event persistence, and gift streak handling.
- **Phase 3 — Trigger Engine (implemented):** persisted rules, declarative conditions, cooldowns/counters, typed actions, transactional outbox, mock dispatch, APIs, and monitoring.
- **Phase 4 — Game Management (implemented):** persistent game registry, bounded capabilities, game sessions, players, lifecycle validation, and management APIs.
- **Phase 5 — Command Bus and Game SDK (implemented):** routing, acknowledgments, retries, reconnects, and integration SDK.
- **Phase 6 — Event Simulator (implemented):** deterministic simulated gifts/likes/comments/follows/shares, stored-event replay, bounded load generation, run metadata and cancellation.
- **Phase 7 — TikTok LIVE Integration (implemented):** connector adapter, lifecycle/reconnect/error handling, normalization, compliance, and connector limitations.
- **Phase 8 — Production Deployment Preparation (complete):** unit template, loopback verification, and verified SQLite backup/recovery. Activation and exposure require separate approval.
- **Phase 9 — Frontend and Control Dashboard (complete):** loopback operator views and controls for events, rules, sessions, simulator and TikTok connections.
- **Phase 10 — Interactive Game Development (complete):** Signal Catch with solo play and verified simulator-to-game command delivery.

Phase 7 was verified with fixtures and a production build. Real TikTok LIVE verification remains pending.
