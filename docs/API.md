# API reference

All API errors use `{ "error": { "code": "...", "message": "..." }, "requestId": "..." }`. Successful responses are JSON. HTTP requests are limited to 64 KiB and globally rate-limited to 120 requests/minute per client.

| Method/path           | Auth   | Purpose                                                                  |
| --------------------- | ------ | ------------------------------------------------------------------------ |
| `GET /health`         | No     | Minimal liveness response and protocol version.                          |
| `GET /ready`          | No     | Confirms SQLite can answer a query; returns 503 otherwise.               |
| `GET /api/v1/status`  | Bearer | Protocol version and uptime.                                             |
| `GET /api/v1/metrics` | Bearer | Uptime, process memory, active Socket.IO clients, request totals/errors. |

Socket.IO connections provide `auth.token` and `auth.handshake`, where the handshake conforms to `HandshakeSchema` in `@liveplay/shared-protocol`. Server emits `server:welcome`; clients may send `client:heartbeat` with a callback for acknowledgment. The protocol version is `1.0.0`.

OpenAPI JSON is registered at `/documentation/json`; the interactive UI at `/docs` is registered only when `DOCS_ENABLED=true`. The HTTP bearer scheme is `bearerAuth`.
