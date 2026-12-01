# Gift accounting

Single gifts represent an increment of count and finalize immediately. Repeatable gifts report a cumulative count under (source, streamId, userId, giftId, streakId). The adapter must distinguish individual streaks and supply a different sourceEventId for each distinct update when available.

A worker stores the maximum cumulative count and emits only the positive difference as delta. For reports 2, 2, 1, 5-final the deltas are 2, 0, 0, 3. A final with a smaller count still closes at the previous maximum. Finalized and timed-out keys remain tombstones for the deduplication horizon. Later reports for those keys produce zero delta. This can undercount an upstream correction after finalization. Reusing a streak key within this horizon suppresses a genuinely new combo.

A progressing update refreshes the deadline using its server receipt time. Duplicates and regressions do not extend it. A periodic sweep closes expired streaks after earlier queued work in the same partition is handled. A later arrival past the deadline also closes the prior streak transactionally. Timeout marks the last progressing history record as finalized and publishes gift.finalized with reason timeout. The count has already been applied.

Future consumers can use normalized.gift.delta for incremental rules or gift.finalized.total for once-per-combo rules. Adding both for the same rule double counts gifts. The bounded streak table includes closed keys. If full, the event receives bounded retries and a durable STREAK_CAPACITY failure, visible in history. Tune capacity, timeout and retention for expected unique combos.
