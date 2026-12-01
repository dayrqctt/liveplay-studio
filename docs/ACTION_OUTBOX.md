# Action Outbox

`action_outbox` is the durable handoff from triggers to the in-process `ActionDispatcher`. An action stores its versioned command, stable idempotency key, optional game/player target, state, retry count, retry time and sanitized last error. Untargeted legacy actions use the deterministic `MockGameAdapter`. Targeted actions use the Phase 5 Command Bus and `command_deliveries` stores only delivery metadata, not a second payload copy.

Delivery states are `pending`, `processing`, `delivered`, and terminal `failed`. A dispatcher claims bounded batches of due pending rows, retries temporary errors at exponential delays (up to three attempts), and records permanent errors immediately. Failed actions can be explicitly requeued through the authenticated retry endpoint. Startup returns interrupted `processing` rows to `pending`.

This is at-least-once delivery. A process crash after a receiver performs work but before this process records a completed acknowledgement can redeliver the same command. Games must enforce `idempotencyKey` to prevent duplicate external execution; the SDK supports a pluggable persistent idempotency store. `accepted` means receipt only; `completed` means the action handler reported success. No exactly-once game execution is claimed. One backend process must own a database.
