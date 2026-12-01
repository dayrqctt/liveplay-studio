# LivePlay Studio: persistent project instructions

## Objective

Build a personal-use modular monolith that receives normalized live interactions and eventually dispatches game actions. Implement only the currently approved phase. Read the project state for completed phases and the current approval boundary.

## Architecture rules

- Keep HTTP, realtime, protocol, configuration, database, and future game/event modules separated.
- Keep the shared protocol independent of the backend and validate all network payloads at runtime.
- Add new game integrations through the protocol and adapters, not game-specific core branches.
- Use SQLite locally, Drizzle for typed database access, and versioned migrations. Avoid premature tables and infrastructure.
- Bind to 127.0.0.1 by default. Do not add Redis, containers, frontend apps, or external service dependencies without an approved need.

## Coding standards

- TypeScript strict mode; explicit boundary types; small modules; Zod validation for configuration and external inputs.
- Pino structured logs. Never log bearer tokens, credentials, or sensitive payloads.
- Use parameterized database queries and transactions for state changes.
- Keep API responses stable and versioned. Document changes in docs/API.md and docs/ARCHITECTURE.md.

## Security restrictions

- Personal single-owner access only; protect administration endpoints with bearer authentication and timing-safe token comparison.
- Production requires a strong API_TOKEN. Keep `.env`, SQLite files, and secrets out of version control.
- Use request size limits, rate limiting, secure headers, explicit CORS origins, and safe errors.
- Never bind publicly, expose port 8787, or change host firewall/network services without owner approval.
- Do not change 9Router, Nginx, SSH, OpenCode, AppArmor, firewall rules, global Node.js, or the operating system. Never run privileged commands or install persistent systemd services in Phase 2.

## Testing requirements

- Use Vitest; isolate each test with temporary or in-memory databases.
- Cover configuration, HTTP, auth, migration idempotence, protocol validation, realtime authentication/messages, errors, and lifecycle.
- Tests must not use TikTok LIVE or production database files.
- Run typecheck, lint, build, tests, and applicable local integration checks before reporting completion. Report commands and actual outcomes.

## VPS protection

The host is Ubuntu 24.04 ARM64 with 2 vCPU, 11 GiB RAM, and approximately 80 GB free storage. Existing services are 9Router, Nginx, SSH, and OpenCode. Preserve them. Keep all project writes within this repository. Ask before privileged operations or writes outside it.

## Phase workflow

1. Audit only this workspace and necessary host facts; preserve existing files.
2. State a concise plan, implement one approved phase, then verify it.
3. Document actual behavior and limitations; never claim unexecuted verification.
4. Stop at phase boundary and wait for owner approval before beginning the next phase.

## Future Codex sessions

Start each new session by reading `docs/PROJECT_STATE.md` and `docs/HANDOFF.md`, then read these instructions and the current README/roadmap. Read `docs/DECISIONS.md` when architecture decisions are relevant. Inspect `git status` and only the files required for the current task; use targeted searches and bounded terminal output rather than repository-wide scans or large file dumps. Continue the modular monolith and preserve the security/service restrictions above. Do not infer approval for later phases from the roadmap.

Before changing event processing, read docs/EVENT_ENGINE.md, docs/EVENT_PROTOCOL.md and docs/GIFT_STREAKS.md. Keep acceptance and deduplication atomic, preserve stream ordering, and publish results only after commit. Use isolated databases for benchmarks. Phase 8 requires owner approval. Run TikTok checks with mocks unless the owner supplies an authorized public LIVE stream for a real smoke test.

## Session efficiency and checkpoints

- Keep explanations concise. Avoid repeating successful tests unless a change or the task requires them.
- Update project memory after every completed milestone; never store secrets in project memory.
- Create a verified local Git checkpoint between phases.
- Stop after completing the approved milestone and wait for owner approval before beginning the next phase.
