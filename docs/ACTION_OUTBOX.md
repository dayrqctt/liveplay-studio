# Action Outbox

`action_outbox` is the durable handoff from triggers to the in-process `ActionDispatcher`. An action stores its versioned command, stable idempotency key, state, retry count, retry time and sanitized last error. The Phase 3 default is a deterministic `MockGameAdapter`; it has no network or game integration.

Delivery states are `pending`, `processing`, `delivered`, and terminal `failed`. A dispatcher claims bounded batches of due pending rows, retries temporary errors at exponential delays (up to three attempts), and records permanent errors immediately. Failed actions can be explicitly requeued through the authenticated retry endpoint. Startup returns interrupted `processing` rows to `pending`.

This is at-least-once delivery. A process crash after a receiver performs work but before this process records delivery can redeliver the same command. Future adapters must enforce `idempotencyKey` to prevent duplicate external execution; Phase 3 does not claim exactly-once game execution. One backend process must own a database.
