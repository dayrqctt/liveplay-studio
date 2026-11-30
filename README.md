# LivePlay Studio

Personal-use modular monolith for turning future live interaction events into game actions. This repository implements **Phase 1 only**: a secure backend foundation with Fastify, Socket.IO, SQLite/Drizzle, Zod, Pino, and a versioned shared protocol. It does not connect to TikTok LIVE or run games.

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

The database uses Node's built-in `node:sqlite` through Drizzle's native adapter, avoiding external native dependencies on ARM64. Swagger UI is off by default. Admin REST endpoints and Socket.IO handshakes require a bearer token. Readiness checks SQLite; health is minimal. See [Architecture](docs/ARCHITECTURE.md) and [Deployment](docs/DEPLOYMENT.md).
