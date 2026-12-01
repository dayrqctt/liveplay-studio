# Event Engine

Run one backend process per database. POST acknowledgment means that admission committed. SQLite stores the privacy-minimized normalized event and the optional unique (source, stream, sourceEventId) record in one write transaction. A duplicate returns the original ID even when the queue is full. Retention of keys and history is independent. An ID can outlive its history record. Without a stable source identifier every submission is distinct. Identical likes or single gifts may be legitimate.

events doubles as a persistent bounded queue. Workers select the oldest pending sequence in each (source, stream) partition. Up to QUEUE_WORKERS partitions may run concurrently. SQLite writes are synchronous and serialized. No global completion order is guaranteed. Depth counts active and queued work. When capacity is reached new submissions receive 503 and no key is committed. Retry with backoff and the same sourceEventId. Pending events survive restart. Shutdown stops admission and scheduling, waits for in-flight jobs, and leaves other committed jobs pending for startup.

Workers try each event at most three times following recorded processing errors. On the third error the record becomes failed with a sanitized reason. Review failures through history. Gift state and event completion commit together. Fatal storage errors can prevent failure accounting until storage recovers. An abrupt crash before processing commits leaves the job pending. A crash after commit can lose an in-process notification. Durable history is the recovery interface. The bus does not guarantee delivery to external consumers; Phase 3 will need durable consumer offsets or an outbox for reliable actions.

EventEngine.bus.subscribe(listener) returns an unsubscribe function. A normalized signal carries the processed event and optional gift accounting. gift.finalized links final accounting to its event ID. Other signals carry monitoring information. Listener exceptions and rejected promises are isolated from the worker. Subscribers must bound their own asynchronous work. On close the engine detaches subscribers.

| Setting | Default | Meaning |
|---|---:|---|
| EVENT_MAX_BYTES | 16384 | Ingest byte limit, maximum 65536 |
| QUEUE_CAPACITY | 512 | Outstanding committed events |
| QUEUE_WORKERS | 2 | Concurrent partitions (1–8) |
| EVENT_RETENTION_DAYS | 7 | History of completed or failed events |
| DEDUP_RETENTION_DAYS | 7 | Idempotency horizon and closed streak retention |
| STREAK_TIMEOUT_MS | 10000 | Inactivity deadline |
| STREAK_CAPACITY | 10000 | Maximum stored combo keys including tombstones |

Maintenance runs in bounded batches. Each cleanup pass deletes at most 512 expired rows per table. Active work and records needed for timeout finalization are protected. Delayed cleanup can extend physical retention. SQLite reuses free pages. No automatic VACUUM. Process counters reset on restart; queue depth and active streak count come from SQLite. Latency measures server receipt to processing commit and includes queue time. Authentication failures and rate-limited requests do not enter the engine counters.
