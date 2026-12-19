# Reproducible backend benchmark

Build the native service and HTTP workload driver with Go 1.26 and CGO enabled.

```sh
go build -o /tmp/quantbot ./cmd/quantbot
go build -o /tmp/qb-bench ./cmd/qb-bench
/tmp/qb-bench -binary /tmp/quantbot -agents 1000 -cycles 10 -parallel 128
```

The driver starts an isolated service, creates strategies and sessions over HTTP, simulates reporting Agents and checks acknowledged counts against persisted samples. It cleans up the process and data directory on exit. It uses GOMAXPROCS=2. Every 23rd report is replayed unchanged to verify duplicate handling. Other flags include `-points`, `-streams`, `-controls`, `-history`, `-themes` and `-idle`.

## Local run on 2026-11-14

Darwin arm64, Mac18,5, 12 CPU cores and 16 GiB RAM. This local run uses two Go execution threads. CPU is cumulative process time divided by elapsed time, so 100% is one core. Peak RSS includes initialization and password hashing. The driver samples authenticated diagnostics every 20 ms, which adds measurement overhead. Queue peaks are sampled. Workload timings exclude strategy/session provisioning and SSE setup.

| Workload | Records | Elapsed s | Writes/s | Report P95 ms | Peak RSS MiB | Retries |
| --- | --- | --- | --- | --- | --- | --- |
| idle | 0 | 3.001 | 0 | 0.00 | 85.5 | 0 |
| agents-10 | 1000 | 2.694 | 371 | 36.98 | 142.1 | 0 |
| agents-100 | 3000 | 0.979 | 3065 | 82.56 | 155.8 | 0 |
| agents-1000 | 10000 | 2.847 | 3513 | 82.05 | 125.9 | 0 |
| high-frequency | 100000 | 3.861 | 25898 | 252.33 | 158.0 | 0 |
| mixed-control | 30000 | 1.894 | 15843 | 59.82 | 158.6 | 0 |
| sse-500 | 3000 | 0.685 | 4379 | 25.93 | 164.3 | 0 |

All seven workloads completed with matching sent and persisted record counts, zero rejected records and zero workload errors. The mixed-control run completes 100 command lifecycles alongside 30,000 telemetry records. The SSE workload holds 500 subscribers alongside 100 reporting Agents. Exact P50/P95/P99, CPU, WAL sizes, sampled queue depths and counters are recorded in the adjacent JSON artifacts.

## SQLite driver comparison

Two temporary builds used the same HTTP workload and schema from `387fd27`. The alternate build selected `modernc.org/sqlite v1.62.0` with CGO disabled and mapped its connection settings and error codes. Both runs used WAL, FULL durability, immediate writer transactions, one writer, four readers and GOMAXPROCS=2. No alternate driver is required to build QuantBot.

```sh
/tmp/qb-bench -binary /tmp/quantbot -agents 100 -cycles 5 -points 200 -parallel 50 -history 50
```

The table reports medians from three alternating runs per driver on the same Darwin arm64 host. Every run persisted all 100,000 unique records and correctly acknowledged 4,200 replays.

| SQLite driver | Writes/s | Report P95 ms | History P95 ms | Peak RSS MiB |
| --- | --- | --- | --- | --- |
| mattn/go-sqlite3 v1.14.53 | 27,941 | 430.04 | 0.18 | 159.7 |
| modernc.org/sqlite v1.62.0 | 22,838 | 513.88 | 0.21 | 170.9 |

Keep mattn/go-sqlite3 for the higher measured throughput and lower measured memory on this workload. Raw results are in [benchmarks/sqlite](benchmarks/sqlite). [mattn/go-sqlite3](https://github.com/mattn/go-sqlite3) · [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite@v1.62.0)

## Linux run with a CPU and memory limit

Linux arm64 in Docker Desktop, limited to 2 CPUs and 2 GiB RAM. The load driver and service shared the limit. The host used local storage, so these numbers do not measure network or disk performance on a hosted VPS.

```sh
docker run --rm --platform linux/arm64 --cpus 2 --memory 2g \
  -v "$PWD:/src:ro" -w /src golang:1.26-bookworm bash -ec '
  go build -o /tmp/quantbot ./cmd/quantbot
  go build -o /tmp/qb-bench ./cmd/qb-bench
  /tmp/qb-bench -binary /tmp/quantbot -agents 1000 -cycles 10 -parallel 128
  /tmp/qb-bench -binary /tmp/quantbot -agents 100 -cycles 5 -points 200 -parallel 50 -history 50
  /tmp/qb-bench -binary /tmp/quantbot -agents 100 -cycles 30 -points 10 -parallel 50 -controls 100 -streams 500 -themes 250'
```

| Workload | Persisted records | Writes/s | History P95 ms | Peak RSS MiB |
| --- | --- | --- | --- | --- |
| 1000 Agents | 10,000 | 3,360 | 0.12 | 159 |
| High-rate writes and history | 100,000 | 22,576 | 0.28 | 155 |
| Telemetry, commands, SSE and themes | 30,000 | 14,830 | 0.32 | 166 |

The mixed run completed 100 command lifecycles and held 500 SSE subscribers. It switched between Classic and Lumina 250 times and read back the selection after every change. Theme activation took 8.53 ms at P95 and 15.18 ms at P99. All workloads matched the expected sample counts with no request errors or retries. See [raw results](benchmarks/linux-2cpu) for CPU, P50/P95/P99, queue peaks, WAL sizes and duplicate acknowledgements. These are short load tests; no long-duration soak was run.

## Trading monitor comparison

[Raw run records and local query timings](benchmarks/trading-monitor.json) include duplicate acknowledgements, WAL sizes, queue depth, CPU, RSS and latency distributions. The service ran locally on Darwin arm64 with Go 1.27.4 and GOMAXPROCS=2. This run had no VPS memory cap. The same HTTP driver at `3955133` launched fresh isolated builds of `94bb23e` and `3955133`. Subsequent changes to the account table and host capacity ID validation are outside the measured ingestion path.

For each pair use `-agents 100 -parallel 32` with the cycle count below. Run each pair three times, reversing the order on the second trial. Values are medians of three measurements for each column. The latency percentiles are for report requests.

| Cycles | Build | Writes/s | P50 ms | P95 ms | P99 ms | CPU % | Peak RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | Baseline | 2550.55 | 5.91 | 9.69 | 13.99 | 118.55 | 154.34 |
| 10 | Candidate | 2125.33 | 7.05 | 11.62 | 13.90 | 217.72 | 155.34 |
| 100 | Baseline | 2307.84 | 6.68 | 11.31 | 15.79 | 127.95 | 158.14 |
| 100 | Candidate | 2313.76 | 6.63 | 11.40 | 15.94 | 123.83 | 158.80 |

The sustained median changed by +0.26% while P95 increased by 0.09 ms. The short run lost 16.7% throughput with a higher CPU median. The short candidate trials spanned 2093–2639 writes/s. Earlier development runs also varied in direction (roughly 2463 → 2093 and 2206 → 2773 writes/s). No reproducible throughput gain is established. Investigate CPU with longer repeated runs on a dedicated target before sizing production.

| Additional candidate workload | New records | Writes/s | Report P95 ms | Peak RSS MiB |
| --- | ---: | ---: | ---: | ---: |
| Idle, 2 seconds | 0 | 0 | — | 87.0 |
| 10 Agents × 10 cycles | 100 | 551 | 15.06 | 95.4 |
| 1000 Agents × 3 cycles, parallel 96 | 3000 | 3353 | 30.15 | 163.8 |
| 100 Agents × 10 cycles × 50 samples, parallel 64 | 50000 | 26038 | 117.41 | 165.3 |
| 100 Agents × 10 cycles, 12 controls, 100 SSE, 2 theme switches, parallel 48 | 1000 | 2560 | 13.83 | 160.2 |

Across all 17 archived runs including baseline, 120,100 sent records matched inserted acknowledgements and the persisted increase. The driver observed 5,189 duplicate acknowledgements with no reported rejections or write failures. The driver exercises standard telemetry, and its mixed workload installs the bundled Lyra package before switching to it and back to Classical.

### Authenticated trading reads

The local paper replay database started with one strategy, 13,053 profile events and 60,184 standard samples. With the replay running, a single loopback Python HTTP client polled the following GET paths in rotation. Discard the first round and measure 50 rounds including response parsing. Times use nearest ranks. Both feeds returned 50 rows. This measures warm local reads on `4709547`. It does not estimate many-account, cold-disk or concurrent reader performance.

| Path under /api | P50 ms | P95 ms | P99 ms |
| --- | ---: | ---: | ---: |
| trading/accounts | 0.39 | 0.46 | 0.55 |
| trading/curve?environment=paper&currency=USD&hours=24 | 0.49 | 0.55 | 0.61 |
| trading/feed?view=fills | 1.20 | 1.34 | 1.44 |
| trading/feed?view=events | 0.63 | 0.77 | 0.89 |
| monitor/activity | 0.86 | 0.97 | 1.41 |
| monitor/status | 0.35 | 0.43 | 0.48 |
