# Event simulator

Phase 6 adds bounded synthetic input, replay and load generation. The simulator is an orchestration layer only: every simulated event is submitted through `EventEngine.ingest`, so normalization, admission, deduplication, partitioning, the trigger ledger, the transactional outbox and command delivery behave exactly as they do for a real source.

It never writes to `events`, `action_outbox` or any engine table directly, never bypasses the owner bearer token, and never binds a new listener. All endpoints are loopback-only and require the owner token.

## Model

| Kind | What it does |
| --- | --- |
| `scenario` | Deterministic synthetic events, generated up front, then submitted as fast as queue headroom allows. |
| `load` | Deterministic synthetic events paced at a fixed rate for a fixed duration, with optional repeated submissions. |
| `replay` | Re-submits stored event envelopes from history, filtered and rate-limited. |

A run is described by `simulation_runs` metadata only (`kind`, `state`, counters, timings, the accepted request, stream IDs). Event payloads and commands are never copied: they remain in the existing tables. Deleting a run row would not delete event or command history; no deletion endpoint exists in this phase.

Only one run executes at a time per process. A second start returns `409`. `POST /runs/:runId/cancel` sets a cancellation flag; in-flight work stops at the next submission boundary and the run finishes as `cancelled`.

## Determinism

`SimulationRandom` is a mulberry32 generator seeded from the request. The same seed, mix and stream configuration always produce the same inputs, so a preview matches the run. Generated gifts keep a per-`(stream, user, gift)` open streak and report cumulative counts, which exercises `GIFT_STREAKS.md` semantics; the count never regresses and `final` is set once per streak.

`sourceEventId` values are unique per generated event, prefixed with the run seed, so two scenario runs of the same seed deliberately collide only when the deduplication horizon still holds the earlier key. Use a different seed to simulate a genuinely new stream of interactions.

## Bounds

| Setting | Default | Meaning |
| --- | ---: | --- |
| `SIMULATOR_ENABLED` | true | Disables every simulator route when `false` (409). |
| `SIMULATOR_MAX_EVENTS` | 20000 | Events per run; the request is rejected with 400 above this. |
| `SIMULATOR_MAX_RATE` | 200 | Maximum `ratePerSecond` for load runs. |

Fixed bounds in the request contract: at most 8 streams, `events` 1–5000 per stream, `users` 1–500, `ratePerSecond` 1–2000 (load) or 0–2000 (replay), `durationSeconds` 1–300, `duplicateEvery` 0–100, `limit` 1–5000 for replay and 1–50 for preview.

Simulated submissions wait while queue depth is at capacity, so a run applies backpressure instead of producing `503` noise. A run that submits nothing because the queue never drains stops and is marked `failed` with a bounded reason.

## Lifecycle and recovery

`queued` exists in the storage contract; the current implementation inserts directly as `running` because a run executes in-process immediately. Terminal states are `completed`, `failed` and `cancelled`. `interrupted by shutdown` is recorded for any run still `queued` or `running` when the process closes, so stale rows never claim activity after a restart.

Run rows survive restarts. Their counters describe orchestration only: whether the engine processed each event is answered by `GET /api/v1/events` and `GET /api/v1/events/stats`, and whether commands executed is answered by `GET /api/v1/commands/metrics`.

## Local measurements

`node scripts/simulator-load.mjs` after `npm run build` runs three paced stages against an isolated temporary WAL database and prints one JSON line per stage. See [PERFORMANCE](PERFORMANCE.md) for the recorded results.
