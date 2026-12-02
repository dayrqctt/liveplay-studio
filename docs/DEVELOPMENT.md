# Development

Use Node.js 26.13.1, npm 11, and Git. The commands below use an Ubuntu or WSL shell. SQLite is provided by `node:sqlite`.

## First run

From the repository root, run `npm ci` to install the versions in the lockfile. Copy `.env.example` to `.env` and set `API_TOKEN` to a private value generated with `openssl rand -base64 48`. Keep `TIKTOK_ENABLED=false` for development with the simulator.

Run `npm run dev`, then open [the local dashboard](http://127.0.0.1:8787/studio). If the dashboard rejects the token, check the `API_TOKEN` in `.env` and restart the development process after editing it. The [readiness endpoint](http://127.0.0.1:8787/ready) checks SQLite without an owner token.

The app applies migrations at startup. Run `npm run db:migrate` to apply them separately. The default database is `data/liveplay.sqlite`. If only the legacy `apps/backend/data/liveplay.sqlite` exists, the default opens it. Set an explicit path to choose a specific file. Use `DATABASE_PATH=:memory:` for a disposable instance.

## Checks

```sh
npm run typecheck
npm run lint
npm run build
npm test
```

Tests use isolated databases and require loopback networking for the HTTP and Socket.IO integration tests. Tests do not need a TikTok or Euler credential. To run a bounded local benchmark, build first, then choose a script from [Performance](PERFORMANCE.md).

## Build and run

Run `npm run build` followed by `npm start` to run the built app from the repository root. These commands build the shared protocol, the game SDK, the backend, and the Signal Catch browser bundle. The development command compiles the game bundle at startup. After editing game browser code, run `npm run build:game` and reload its page.

For live credentials and backup procedures, see [TikTok setup](TIKTOK_INTEGRATION.md) and [Deployment](DEPLOYMENT.md).
