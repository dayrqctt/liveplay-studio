# API reference

All API errors use `{ "error": { "code": "...", "message": "..." }, "requestId": "..." }`. Successful responses are JSON. Ordinary HTTP requests are limited to 64 KiB and globally rate-limited to 120 requests/minute per client.

| Method/path           | Auth   | Purpose                                                                  |
| --------------------- | ------ | ------------------------------------------------------------------------ |
| `GET /health`         | No     | Minimal liveness response and protocol version.                          |
| `GET /ready`          | No     | Confirms SQLite can answer a query; returns 503 otherwise.               |
| `GET /api/v1/status`  | Bearer | Protocol version and uptime.                                             |
| `GET /api/v1/metrics` | Bearer | Uptime, process memory, active Socket.IO clients, request totals/errors. |

Socket.IO connections provide `auth.token` and `auth.handshake`, where the handshake conforms to `HandshakeSchema` in `@liveplay/shared-protocol`. Server emits `server:welcome`; clients may send `client:heartbeat` with a callback for acknowledgment. The protocol version is `1.0.0`.

OpenAPI JSON is registered at `/docs/json`; the interactive UI at `/docs` is registered only when `DOCS_ENABLED=true`. The HTTP bearer scheme is `bearerAuth`.

## Event endpoints

All five endpoints use the owner bearer token. Time filters apply to server receipt, inclusive. Query parameters and input bodies follow the shared Zod schemas.

| Method and path | Result |
|---|---|
| POST /api/v1/events/ingest | 202 after commit or 200 for duplicate, both return `{eventId,duplicate}`. Invalid JSON/contract 400, unsupported content type 415, excess bytes 413, rate limit 429, full/closing 503 with Retry-After. |
| GET /api/v1/events | `{items,nextBefore}`, newest first. Pass numeric `before=nextBefore` for the next page. Limit 1–100, default 25. Filters: streamId, eventType, from, to (ISO timestamps). |
| GET /api/v1/events/:eventId | Event record with status, attempts, failure and gift accounting. Unknown UUID returns 404. |
| GET /api/v1/events/stats | Process counters, latency in milliseconds, persistent queue depth and active streak count. |
| GET /api/v1/events/queue/status | Pending depth including active jobs, active workers, worker and capacity limits. |

Ingest permits 6000 requests per minute per client. Inspect `/docs/json` with DOCS_ENABLED=true on loopback. See [source message examples and Socket.IO subscription](EVENT_PROTOCOL.md).

## Trigger and action endpoints

All endpoints below require the owner bearer token and use strict Zod validation. Rule bodies contain `name`, `eventType`, optional `streamId`, `enabled`, `priority`, declarative `conditions`, `cooldown`, optional `threshold`, and one or more typed actions. Rule deletion archives it.

| Method and path | Result |
|---|---|
| GET /api/v1/triggers | Paginated active trigger rules. |
| POST /api/v1/triggers | Creates a rule (201). |
| GET/PATCH/DELETE /api/v1/triggers/:id | Retrieves, updates (incrementing revision), or archives a rule. |
| POST /api/v1/triggers/:id/enable | Sets `{enabled:boolean}`. |
| POST /api/v1/triggers/dry-run | Evaluates a source event without persistence side effects. |
| GET /api/v1/actions | Paginated action history; filters: `before`, `status`, `eventId`. |
| GET /api/v1/actions/:actionId | Retrieves action command and lifecycle state. |
| POST /api/v1/actions/:actionId/retry | Requeues a terminal failed action (202), otherwise 409. |
| GET /api/v1/triggers/metrics | Trigger evaluation and outbox metrics. |

Socket.IO subscribers additionally receive `trigger.matched`, `trigger.skipped`, `action.queued`, `action.delivered`, and `action.failed`. They are monitoring projections only; query the authenticated API for durable state.

## Game Management endpoints

All endpoints below require the owner bearer token. They accept strict, bounded Zod contracts and ordinary request limits. A game ID is lowercase `[a-z][a-z0-9_-]{0,63}`; game versions are semantic versions. Configuration and metadata are at most 32 primitive settings, and capability declarations are bounded parameter contracts rather than executable JSON Schema.

| Method and path | Result |
|---|---|
| GET/POST `/api/v1/games` | Lists registered games or creates one (201). |
| GET/PATCH `/api/v1/games/:gameId` | Retrieves or changes game metadata, configuration, or enabled state. |
| GET `/api/v1/games/:gameId/capabilities` | Lists declared action capabilities for a game. |
| PUT/DELETE `/api/v1/games/:gameId/capabilities/:actionType` | Creates/replaces or removes a bounded action parameter declaration. |
| GET/POST `/api/v1/game-sessions` | Lists sessions (filters: `gameId`, `state`, `before`, `limit`) or creates a `created` session (201). |
| GET `/api/v1/game-sessions/:sessionId` | Retrieves durable session state and timestamps. |
| POST `/api/v1/game-sessions/:sessionId/start` | Moves `created` or `recovering` to `active`. |
| POST `/api/v1/game-sessions/:sessionId/stop` | Moves `created`, `active`, or `recovering` to `stopped`. |
| POST `/api/v1/game-sessions/:sessionId/recover` | Moves `active` or `stopped` to `recovering`; accepts bounded metadata. |
| GET/POST `/api/v1/game-sessions/:sessionId/players` | Lists players or joins a player to an `active`/`recovering` session. |
| DELETE `/api/v1/game-sessions/:sessionId/players/:playerId` | Marks a joined player as left (204). |

There can be only one `active` or `recovering` session for one `(gameId, streamId)`. A player ID is unique within a session but can exist in other sessions.

## Command Bus and game gateway

All HTTP endpoints below require owner bearer authentication. A targeted trigger action sets optional `gameId` and `playerId` alongside its existing `actionType` and `parameters`; its payload must satisfy the registered capability for the active `(gameId, streamId)` session.

| Method and path | Result |
| --- | --- |
| GET/POST `/api/v1/game-sessions/:sessionId/credentials` | Lists redacted credential metadata or issues one scoped bearer (201). The plaintext bearer is returned only by POST. |
| POST `/api/v1/game-sessions/:sessionId/credentials/:credentialId/revoke` | Revokes an active credential (204). |
| GET `/api/v1/game-connections` | Current authorized game connections, without secrets. |
| GET `/api/v1/commands/deliveries` | Durable delivery history; filters `limit`, `status`. |
| GET `/api/v1/commands/metrics` | Connected clients, pending, acknowledgements, failures, retries, expiry, reconnects and average latency. |

## Event simulator

All simulator endpoints require the owner bearer token. They are orchestration only and submit through the ordinary ingestion path. See [SIMULATOR.md](SIMULATOR.md).

| Method and path | Result |
| --- | --- |
| GET `/api/v1/simulator/config` | Current bounded limits and whether a run is active. `409` when `SIMULATOR_ENABLED=false`. |
| POST `/api/v1/simulator/preview` | `{request, limit}`; returns `{kind, total, sample, truncated}` without submitting anything. |
| POST `/api/v1/simulator/runs` | Starts `{kind:"scenario"\|"load"\|"replay", ...}` (202). `400` above bounds, `409` when a run is already active. |
| POST `/api/v1/simulator/scenarios` | Same as `/runs` with `kind` forced to `scenario`. |
| POST `/api/v1/simulator/load` | Same as `/runs` with `kind` forced to `load`; 10 requests/minute. |
| POST `/api/v1/simulator/replay` | Same as `/runs` with `kind` forced to `replay`; 10 requests/minute. |
| GET `/api/v1/simulator/runs` | `{items, nextBefore, running}` newest first. |
| GET `/api/v1/simulator/runs/:runId` | Durable run counters, timing and bounded error. `404` when unknown. |
| POST `/api/v1/simulator/runs/:runId/cancel` | Requests cancellation of the active run and returns its current state. |

Run states are `queued`, `running`, `completed`, `failed` and `cancelled`. Counters are orchestration facts only: engine truth stays in `/events` and `/commands`.

Games use Socket.IO namespace `/game` on the existing loopback server, with `auth.credential` and `auth.handshake` (`protocolVersion`, `gameId`, `sessionId`, `gameVersion`, client identification). They receive `game:command`, emit `game:command-ack` (`accepted`, `completed`, or `failed`), and may emit `game:heartbeat`. `completed` is the execution acknowledgement; `accepted` is not delivery success. Duplicate command IDs and acknowledgements are safe. See [GAME_SDK.md](GAME_SDK.md).

## TikTok LIVE connections

Owner bearer authentication applies to every operation. IDs are UUIDs. The create body accepts only `username` (case-normalized, optional leading `@`). Query parameters and unexpected body fields are rejected. A disabled connector can still store and list configuration.

| Method and path | Response |
|---|---|
| GET `/api/v1/tiktok/connections` | `200` and `{items}`. |
| POST `/api/v1/tiktok/connections` | `201` and a new `idle` connection. |
| GET `/api/v1/tiktok/connections/:connectionId` | `200` and lifecycle status. |
| POST `/api/v1/tiktok/connections/:connectionId/connect` | `202` and a `connecting` row. Poll status for the outcome. Limit six attempts per minute. |
| POST `/api/v1/tiktok/connections/:connectionId/disconnect` | `200` and the settled row. An inactive row is returned as-is. |
| GET `/api/v1/tiktok/connections/:connectionId/metrics` | `200` and `{counters,queueDepth,peakQueueDepth}`. |
| DELETE `/api/v1/tiktok/connections/:connectionId` | `204` for an inactive connection. |

The connection view includes `id`, `username`, `state`, `roomId`, `streamState`, `lastError`, `reconnectAttempts`, `createdAt` and `updatedAt`. Invalid input returns `400`, unknown IDs return `404`, and disabled, duplicate, capacity or active-delete conflicts return `409`.

The existing authenticated `events:subscribe` monitor additionally emits `connector.state` with stream state and reconnect count, `connector.metrics` with counters and queue depth, and `connector.error` with a sanitized code. Metrics are coalesced and emitted when a connection stops. [TikTok integration and troubleshooting](TIKTOK_INTEGRATION.md)

## Operator dashboard

`GET /studio` serves the local dashboard shell. Its HTML, script and stylesheet are public on the loopback listener and carry no owner data. All operational data and mutations use the same authenticated `/api/v1` routes above. The dashboard shows the most recent 25 entries for paginated views and refreshes on demand.

`GET /studio/signal-catch` serves the solo-capable game shell. Optional audience play uses the existing scoped `/game` Socket.IO namespace with the specific [Signal Catch command contract](SIGNAL_CATCH.md).
