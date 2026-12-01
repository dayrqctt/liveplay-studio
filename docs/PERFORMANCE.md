# Controlled Event Engine load test

Measured on the project VPS on 2026-11-30, aarch64, 2 vCPU, Node v26.13.1. Command after the production build: `nice -n 10 node scripts/event-load.mjs`. Each stage ran for approximately five seconds with its own temporary SQLite WAL file, default queue capacity 512 and two workers. Requests used Fastify injection with real authentication, validation, transactions and workers. Four synthetic streams submitted likes, with every tenth request repeating a stable source ID. Each duplicate was required to return 200 and every new event 202.

| Offered/s | Actual input/s | Processed/s | Submitted | Processed | Duplicates | Rejected / failed | Latency mean / p95 / max (ms) | Peak depth | RSS initial / peak (MiB) | CPU (% of one core) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 10.00 | 9.00 | 50 | 45 | 5 | 0 / 0 | 6.98 / 9 / 12 | 1 | 172.8 / 175.4 | 5.0 |
| 50 | 50.00 | 45.00 | 250 | 225 | 25 | 0 / 0 | 5.73 / 7 / 12 | 1 | 176.0 / 187.0 | 16.2 |
| 100 | 100.02 | 90.02 | 500 | 450 | 50 | 0 / 0 | 5.52 / 7 / 21 | 1 | 188.6 / 198.2 | 23.6 |

Measured latency starts at server receipt and ends at processing commit, including the wait in the queue. Depth includes in-flight work. CPU is process user plus system time divided by elapsed wall time. RSS is sampled at submission boundaries in the shared benchmark process, which includes the load generator. Memory in later stages includes V8 allocations retained from earlier stages. All queues drained. The script stops above 256 MiB RSS, queue depth 256, or 80% of one core in a sampled one-second window.

These measurements describe short paced bursts using a local file and a small history. They exclude network transport and cannot establish sustained capacity, latency under backlog, gift-heavy throughput or long-term retention cost. Real loopback HTTP and Socket.IO were exercised separately in the integration suite.
