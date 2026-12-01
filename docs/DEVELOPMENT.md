# Development

Requirements: Node.js 26.13.1 (ARM64 supported), npm 11, and Git. No native npm SQLite addon is required; SQLite comes from `node:sqlite`.

1. `npm install`
2. `cp .env.example .env` and set `API_TOKEN` to a locally generated value.
3. `npm run db:migrate`
4. `npm run dev`
5. `npm run typecheck`, `npm run lint`, `npm run build`, `npm test`

Tests use temporary isolated databases and do not touch `data/liveplay.sqlite`. The `:memory:` database option is useful for focused tests. Keep the backend bound to loopback during development.

Run commands from the repository root. The root scripts read .env and the normal default path is data/liveplay.sqlite. If only the legacy apps/backend/data/liveplay.sqlite exists, the default opens it. Set an explicit absolute DATABASE_PATH if both files exist.

Run npm test for protocol, HTTP, database, recovery, realtime, queue, game-management, command gateway and SDK tests. Loopback networking must be available for socket integration. Run npm run build then nice -n 10 node scripts/event-load.mjs, `node scripts/command-load.mjs` or `node scripts/simulator-load.mjs` for bounded local load tests. Each stage creates and removes its own temporary WAL database. Build copies all SQL migrations alongside the compiled module.
