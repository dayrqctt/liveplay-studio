# LivePlay Studio

Personal-use modular monolith for turning future live interaction events into game actions. This repository implements **Phases 1–4**: a backend foundation, persistent Event Engine, durable Trigger Engine, and Game Management with Fastify, Socket.IO, SQLite/Drizzle, Zod, Pino, and versioned shared protocols. It does not connect to TikTok LIVE or run games.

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

## Game Management

Authenticated owners register declarative game metadata/capabilities, manage isolated game sessions, and manage session players at `/api/v1/games` and `/api/v1/game-sessions`. This is persistent management only: there is no game client, command gateway, SDK, action delivery, or acknowledgement protocol yet. See [API](docs/API.md) and [Architecture](docs/ARCHITECTURE.md).
