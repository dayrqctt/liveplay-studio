# Controlled Event and Trigger Engine load test

Measured on the project VPS on 2026-12-01, aarch64, 2 vCPU, Node v26.13.1. Command after the production build: `nice -n 10 node scripts/event-load.mjs`. Each stage ran for approximately five seconds with its own temporary SQLite WAL file, default queue capacity 512 and two workers. Requests used Fastify injection with real authentication, validation, transactions, trigger evaluation, transactional outbox and mock delivery. Four synthetic streams submitted likes, with every tenth request repeating a stable source ID. One enabled `add_score` rule generated one action per accepted event. Each duplicate was required to return 200 and every new event 202.

| Offered/s | Actual input/s | Processed/s | Submitted | Processed | Duplicates | Actions queued/delivered/failed | Rejected / failed events | Latency mean / p95 / max (ms) | Peak outbox depth | RSS initial / peak (MiB) | CPU (% of one core) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 10.00 | 9.00 | 50 | 45 | 5 | 45 / 45 / 0 | 0 / 0 | 7.07 / 8 / 21 | 0 | 172.9 / 180.8 | 7.4 |
| 50 | 50.01 | 45.01 | 250 | 225 | 25 | 225 / 225 / 0 | 0 / 0 | 6.87 / 12 / 15 | 0 | 185.4 / 200.5 | 22.5 |
| 100 | 99.89 | 89.90 | 500 | 450 | 50 | 450 / 450 / 0 | 0 / 0 | 8.68 / 19 / 35 | 0 | 200.6 / 200.6 | 32.6 |

Measured latency starts at server receipt and ends at processing commit, including the wait in the queue. Depth includes in-flight work. CPU is process user plus system time divided by elapsed wall time. RSS is sampled at submission boundaries in the shared benchmark process, which includes the load generator. Memory in later stages includes V8 allocations retained from earlier stages. All queues drained. The script stops above 256 MiB RSS, queue depth 256, or 80% of one core in a sampled one-second window.

These measurements describe short paced bursts using a local file, simple rule, mock adapter and small history. They exclude network transport, real game adapters, latency under backlog, gift-heavy throughput and long-term retention cost. Real loopback HTTP and Socket.IO were exercised separately in the integration suite.

## Phase 5 command path benchmark

Measured on the same VPS on 2026-12-01 with `npm run build && node scripts/command-load.mjs`. Every accepted synthetic like matched a targeted `add_score` action and traversed Event Engine → trigger → SQLite outbox → Command Bus → loopback Socket.IO `/game` → SDK handler → completed acknowledgement. Each stage lasts three seconds and uses its own temporary WAL database. Delivery latency is dispatch-to-`accepted`; acknowledgement latency is dispatch-to-`completed`.

| Offered/s | Actual events/s | Executed | Delivery avg (ms) | Ack avg (ms) | Pending/retries/failures | RSS (MiB) | CPU (% one core) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 10.22 | 30/30 | 5.43 | 8.03 | 0 / 0 / 0 | 186.8 | 11.6 |
| 50 | 46.01 | 150/150 | 10.37 | 12.63 | 0 / 0 / 0 | 204.1 | 32.7 |
| 100 | 46.52 | 300/300 | 10.99 | 13.25 | 0 / 0 / 0 | 193.4 | 26.9 |

The command benchmark intentionally uses sequential authenticated Fastify injection, so it is a bounded integration measurement rather than a maximum network-throughput claim. The 100/s offered rate was generator-limited. No retry, terminal failure, or queue backlog occurred in these runs.

## Phase 6 simulator benchmark

Measured on the same VPS on 2026-12-01 with `npm run build && nice -n 10 node scripts/simulator-load.mjs`. Every stage started a `load` run through the authenticated simulator API against its own isolated temporary WAL database, then waited for the queue and outbox to drain. Mix was gifts 20 / likes 30 / comments 20 / follows 10 / shares 10 / joins 5 / subscribes 5 over four synthetic streams, with every tenth submission repeating the previous event. No trigger rule was installed, so the run measures simulator and engine cost only; Phase 3 and Phase 5 measurements cover rule and command cost.

| Offered/s | Duration (s) | Submitted | Accepted | Duplicates | Rejected | Simulator rate (events/s) | Processed/s | Latency mean / max (ms) | Peak queue depth | RSS delta (MiB) | CPU (% one core) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 3 | 30 | 27 | 3 | 0 | 10.15 | 9.13 | 5.85 / 9 | 1 | 4.5 | 5.5 |
| 50 | 3 | 150 | 135 | 15 | 0 | 50.08 | 54.08 | 5.40 / 9 | 1 | 12.8 | 12.5 |
| 100 | 3 | 300 | 270 | 30 | 0 | 99.40 | 143.13 | 5.44 / 28 | 3 | 9.1 | 20.3 |

Every run completed with zero rejected and zero failed submissions, and every queue drained. Processed/s for the 100/s stage exceeds the offered rate because it averages over the whole stage including the drain, and because earlier stages' final events were still being processed. Latency is server receipt to processing commit. These are short, paced, in-process injection bursts with a file-backed database; they exclude network transport, real adapters, gift-heavy streams and long retention cost. Run `node scripts/simulator-load.mjs` to reproduce.

Read the table with three limits in mind. `processed`, `meanLatencyMs`, `maxLatencyMs` and RSS are process-wide counters that keep accumulating across stages in one process, so only the first row is isolated; later rows include work and stall time from earlier stages. `peakQueueDepth` is sampled every 50 ms, so a burst shorter than the sampling interval can be missed. RSS is read inside the process that also runs the load generator, so application and generator memory are mixed and `rssDelta` is not a clean per-stage baseline.

## Phase 7 TikTok fixture benchmark

Run `npm run build`, then `node scripts/tiktok-benchmark.mjs`. The benchmark uses an in-memory database and a mock Webcast source. It warms the mapper before measuring isolated mapping and resets counters, elapsed time, CPU and memory baselines before the paced pipeline stage. It sends 2,400 mixed fixtures in batches of 40, including 200 duplicated messages and 200 invalid messages. The engine processes admission and trigger evaluation with an empty rule set. A separate integration test covers outbox and Game SDK delivery. The benchmark excludes upstream networking and signing, real LIVE throughput and file-backed SQLite I/O.

Measured on ARM64 with Node v26.13.1. This is one run.

| Metric | Mapping only | Mock connector and Event Engine |
|---|---:|---:|
| Received | 2,400 | 2,400 |
| Mapped | 2,200 | 2,200 |
| Processed | — | 2,000 |
| Duplicates | — | 200 |
| Rejected | 200 | 200 |
| Dropped / processing failures | — | 0 / 0 |
| Peak FIFO / engine depth | — | 37 / 32 |
| Mean receipt-to-processing commit | — | 11.45 ms |
| Elapsed | 15.93 ms | 1,581.58 ms |
| Process CPU time | 27.60 ms | 1,551.10 ms |
| Process CPU as fraction of one core | 173.3% | 98.1% |
| RSS start / sampled peak | 172.4 / 172.5 MiB | 172.5 / 227.9 MiB |
| Heap change | +9.0 MiB | −0.4 MiB |

The CPU percentage includes runtime helper threads and may exceed 100%. RSS includes the full process and is sampled between batches. Heap deltas depend on GC timing. Engine latency starts at receipt into the Event Engine and excludes time in the connector FIFO. The pipeline stage drains each batch before sending the next.
