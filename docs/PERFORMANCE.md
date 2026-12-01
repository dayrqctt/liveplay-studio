# Controlled Event and Trigger Engine load test

Measured on the project VPS on 2026-12-01, aarch64, 2 vCPU, Node v26.13.1. Command after the production build: `nice -n 10 node scripts/event-load.mjs`. Each stage ran for approximately five seconds with its own temporary SQLite WAL file, default queue capacity 512 and two workers. Requests used Fastify injection with real authentication, validation, transactions, trigger evaluation, transactional outbox and mock delivery. Four synthetic streams submitted likes, with every tenth request repeating a stable source ID. One enabled `add_score` rule generated one action per accepted event. Each duplicate was required to return 200 and every new event 202.

| Offered/s | Actual input/s | Processed/s | Submitted | Processed | Duplicates | Actions queued/delivered/failed | Rejected / failed events | Latency mean / p95 / max (ms) | Peak outbox depth | RSS initial / peak (MiB) | CPU (% of one core) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 10.00 | 9.00 | 50 | 45 | 5 | 45 / 45 / 0 | 0 / 0 | 7.07 / 8 / 21 | 0 | 172.9 / 180.8 | 7.4 |
| 50 | 50.01 | 45.01 | 250 | 225 | 25 | 225 / 225 / 0 | 0 / 0 | 6.87 / 12 / 15 | 0 | 185.4 / 200.5 | 22.5 |
| 100 | 99.89 | 89.90 | 500 | 450 | 50 | 450 / 450 / 0 | 0 / 0 | 8.68 / 19 / 35 | 0 | 200.6 / 200.6 | 32.6 |

Measured latency starts at server receipt and ends at processing commit, including the wait in the queue. Depth includes in-flight work. CPU is process user plus system time divided by elapsed wall time. RSS is sampled at submission boundaries in the shared benchmark process, which includes the load generator. Memory in later stages includes V8 allocations retained from earlier stages. All queues drained. The script stops above 256 MiB RSS, queue depth 256, or 80% of one core in a sampled one-second window.

These measurements describe short paced bursts using a local file, simple rule, mock adapter and small history. They exclude network transport, real game adapters, latency under backlog, gift-heavy throughput and long-term retention cost. Real loopback HTTP and Socket.IO were exercised separately in the integration suite.
