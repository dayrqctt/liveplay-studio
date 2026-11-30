# Development

Requirements: Node.js 26.13.1 (ARM64 supported), npm 11, and Git. No native npm SQLite addon is required; SQLite comes from `node:sqlite`.

1. `npm install`
2. `cp .env.example .env` and set `API_TOKEN` to a locally generated value.
3. `npm run db:migrate`
4. `npm run dev`
5. `npm run typecheck`, `npm run lint`, `npm run build`, `npm test`

Tests use temporary isolated databases and do not touch `data/liveplay.sqlite`. The `:memory:` database option is useful for focused tests. Keep the backend bound to loopback during development.
