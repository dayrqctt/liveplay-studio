# LivePlay Studio

LivePlay Studio turns live interaction events into game actions. **Phases 1–10** include the event and trigger engines, game sessions, durable command delivery, a TypeScript Game SDK, an opt-in TikTok LIVE connector, deployment preparation, the operator dashboard and Signal Catch.

## Quick start

```sh
npm install
cp .env.example .env
# Set API_TOKEN to a generated secret, for example: openssl rand -base64 48
npm run db:migrate
npm run dev
```

Defaults: `127.0.0.1:8787`, SQLite at `./data/liveplay.sqlite`. Read [Development](docs/DEVELOPMENT.md), [API](docs/API.md), [Security](docs/SECURITY.md), and [Roadmap](docs/ROADMAP.md).

## Checks

`npm run typecheck`, `npm run lint`, `npm run build`, and `npm test`.

## Design

The database uses Node's built-in `node:sqlite` through Drizzle's local sqlite-proxy callback, avoiding external native dependencies on ARM64. Swagger UI is off by default. Admin REST endpoints and Socket.IO handshakes require a bearer token. Readiness checks SQLite; health is minimal. See [Architecture](docs/ARCHITECTURE.md) and [Deployment](docs/DEPLOYMENT.md).

## Event Engine

Authenticated sources submit normalized gifts, likes, comments and stream activity to `POST /api/v1/events/ingest`. SQLite stores accepted work before acknowledgment. See [engine operation](docs/EVENT_ENGINE.md), [wire format](docs/EVENT_PROTOCOL.md), [gift counting](docs/GIFT_STREAKS.md) and [load measurements](docs/PERFORMANCE.md).

## Trigger Engine

Authenticated owners configure typed rules at `/api/v1/triggers`. Event processing atomically records rule consumption, cooldown/counter state, and versioned action commands in the transactional outbox. The included adapter is a deterministic mock only. See [Trigger Engine](docs/TRIGGER_ENGINE.md) and [Action Outbox](docs/ACTION_OUTBOX.md).

## Event Simulator

Owners can drive deterministic synthetic interactions (gifts, likes, comments, follows, shares, joins, subscribes), replay stored events, and run bounded load tests through `/api/v1/simulator`. The simulator submits through the ordinary ingestion path, keeps its own bounded run metadata, and never bypasses deduplication, the outbox or queue limits. See [Simulator](docs/SIMULATOR.md) and [API](docs/API.md).

## Game Management and command delivery

Authenticated owners register declarative game metadata/capabilities, manage isolated game sessions and players, then issue scoped, revocable credentials for the private `/game` Socket.IO namespace. Trigger actions with an optional `gameId` route through the transactional outbox to the one active matching game session; legacy untargeted actions retain the mock adapter. See [API](docs/API.md), [Architecture](docs/ARCHITECTURE.md), and [Game SDK](docs/GAME_SDK.md).

## TikTok LIVE

Phase 7 adds an opt-in, read-only connector for authorized public LIVE streams. The integration uses the same event and command pipeline as the simulator. The deterministic test suite uses a mock connector. [Setup, permissions and troubleshooting](docs/TIKTOK_INTEGRATION.md)

## Operator dashboard

Open `/studio` on the loopback backend. Unlock with the configured owner API token to inspect backend readiness, event history, and game sessions, toggle existing rules, run a synthetic scenario, or manage an authorized TikTok connection. The dashboard keeps the token in tab memory and clears it on lock or reload.

## Signal Catch

Open `/studio/signal-catch` for a 45-second solo game or connect an owner-created audience session. See [Signal Catch](docs/SIGNAL_CATCH.md) for the simulator walkthrough and scoped credential setup.
