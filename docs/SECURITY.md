# Security

- Default binding is loopback (`127.0.0.1`). Do not publish port 8787 without a separate reviewed deployment plan.
- Generate a token with `openssl rand -base64 48`; set `API_TOKEN` in a protected environment file. Production startup requires a token of at least 32 characters. Development generates an ephemeral token if missing (so admin access requires explicitly setting one for a stable local session).
- Compare equal-length tokens using Node's constant-time `timingSafeEqual`; bearer secrets are redacted in Pino.
- CORS is explicit and rejects wildcard origins. HTTP body size, rate, and security headers are configured.
- Health endpoints do not return configuration, paths, or credentials. Admin routes require auth.
- Do not commit `.env`, tokens, or database files. Keep docs private by default.
- Node's built-in SQLite API is a release candidate in the current Node 26 line. Reassess on Node upgrades and retain migrations/backups before production use.

This is a single-owner foundation, not a hardened public multi-user service. No TLS termination or remote exposure is configured.

Event ingestion and history require the same single-owner token as the admin endpoints. An authenticated owner vouches for the source name. Source names are namespaces, not independent security principals. Socket clients must authenticate and opt in to lifecycle notices. Notifications contain only event ID, bounded rejection reason, or queue depth. Payload and metadata fields are allowlisted. Display names, usernames and avatar URLs are discarded before persistence. Only streak gifts retain userId for accounting. Comments and supplied identifiers can still contain personal information. Keep the database private and choose appropriate retention. Logical cleanup is not secure deletion of backups or SQLite pages.

Game Management endpoints use the owner bearer token and loopback-only process. Phase 5 adds session-scoped game credentials: 32-byte cryptographic random bearers are returned once at issuance, SHA-256 hashed at rest, expiry checked, revocable, and never logged or returned by list APIs. Rotate by issuing a replacement credential, updating the client, then revoking the old one. They cannot authenticate owner endpoints.

Game clients connect only to `/game`, not the owner/monitor namespace. Handshakes bind credential, game, active session, registered game version, and protocol version. The gateway allows one current connection per session; a newer authenticated connection deterministically disconnects the prior one. Commands are emitted directly to that socket, never to an arbitrary room. Socket payloads and connections are bounded by `GAME_MAX_BYTES` and `GAME_MAX_CONNECTIONS`.

The simulator is an owner-only administration surface. Every route requires the same bearer token, binds to loopback, is rate-limited, and validates strict Zod contracts. It holds no credential and adds no listener. `SIMULATOR_ENABLED=false` disables every simulator route with `409`. `SIMULATOR_MAX_EVENTS` and `SIMULATOR_MAX_RATE` cap a run; a run above those bounds is rejected with `400` before any submission. Simulated events are attributable by source `simulator` and are subject to the same queue, retention and payload-minimization rules as any other source. Do not enable the simulator on a database you are not willing to fill with synthetic history.

## TikTok LIVE

The connector defaults to disabled. The owner API accepts a bounded TikTok handle and has no provider URL or credential fields. The adapter uses a fixed public lookup and signer, rejects redirects, permits only secure WebSocket endpoints on TikTok domains, bounds HTTP and WebSocket response sizes, and stops on access restrictions. The optional Euler key is read from the environment and redacted. The connector retains only owner connection configuration and sanitized lifecycle state in its own table. Normalized comment text and the upstream gift-streak identity needed for accounting use the existing Event Engine retention rules. Monitor messages contain lifecycle summaries and counters. Use the adapter only where TikTok, the provider and the stream owner permit it. [TikTok integration](TIKTOK_INTEGRATION.md)
