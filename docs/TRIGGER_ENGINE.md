# Trigger Engine

Phase 3 evaluates persisted declarative rules only after a normalized event reaches the Event Engine worker. Rules match one normalized event type and may optionally scope to a stream. They have a revision, descending priority, typed conditions, independent global/per-stream/per-user cooldowns, an optional persistent threshold, and one or more typed game actions.

Conditions are allowlisted by event type and support `equals`, `not_equals`, numeric comparisons, `contains`, `starts_with`, and `in`. Groups use AND/OR and have a maximum depth of four. Missing values never match. There is no evaluated code, SQL, shell command, or dynamic expression.

Threshold values are `event_count`, `gift_delta`, or `gift_finalized_total`; thresholds are scoped globally, per stream, or per user. `subtract` keeps the remainder and can emit multiple crossings from one event, `reset` clears after a crossing, and `retain` preserves the total. A streak rule must choose either incremental delta or finalized total; configuring both rules is intentional and can double reward.

During an Event Engine transaction the engine inserts a consumption ledger row, updates counters/cooldowns, inserts action outbox rows with stable keys (`eventId:ruleId:revision:crossing:actionIndex`), and marks the event processed. Any failure rolls all of that back. Monitoring notices are published only after the transaction commits. The ledger plus unique outbox keys make replayed events a no-op.

`POST /api/v1/triggers/dry-run` evaluates matching conditions only. It writes no ledger, cooldown, counter, or outbox state and does not simulate prior threshold state.
