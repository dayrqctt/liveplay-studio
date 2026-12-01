# LivePlay Studio

Personal-use modular monolith for turning future live interaction events into game actions. This repository implements **Phases 1 and 2**: a backend foundation and persistent Event Engine with Fastify, Socket.IO, SQLite/Drizzle, Zod, Pino, and a versioned shared protocol. It does not connect to TikTok LIVE or run games.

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
