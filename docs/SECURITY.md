# Security

- Default binding is loopback (`127.0.0.1`). Do not publish port 8787 without a separate reviewed deployment plan.
- Generate a token with `openssl rand -base64 48`; set `API_TOKEN` in a protected environment file. Production startup requires a token of at least 32 characters. Development generates an ephemeral token if missing (so admin access requires explicitly setting one for a stable local session).
- Compare equal-length tokens using Node's constant-time `timingSafeEqual`; bearer secrets are redacted in Pino.
- CORS is explicit and rejects wildcard origins. HTTP body size, rate, and security headers are configured.
- Health endpoints do not return configuration, paths, or credentials. Admin routes require auth.
- Do not commit `.env`, tokens, or database files. Keep docs private by default.
- Node's built-in SQLite API is a release candidate in the current Node 26 line. Reassess on Node upgrades and retain migrations/backups before production use.

This is a single-owner foundation, not a hardened public multi-user service. No TLS termination or remote exposure is configured.
