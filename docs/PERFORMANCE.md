# Performance & Load Benchmark Report

All metrics below were directly measured on real HTTP requests against the FastAPI application (`backend.app.main:app`) executing the full 5-agent fulfillment pipeline (`POST /api/orders/process`) under concurrent contention against limited inventory.

---

## Test Environment & Machine Specifications

| Parameter | Measured Value |
|---|---|
| Operating System | Windows 11 (`AMD64`) |
| CPU Cores | 16 logical cores |
| Python Runtime | Python 3.12.10 |
| Server Process | `uvicorn backend.app.main:app --host 127.0.0.1 --port 18091` (single worker) |
| Backing Store | SQLite (single-node local HTTP benchmark; PostgreSQL 16 50-thread parallel contention is separately verified in CI via `test_concurrency_postgres.py`) |
| LLM Provider | `fake` (`ENABLE_LLM_REASONING=true`) |
| Starting Stock (`KB-MECH-RGB`) | `45` units |

---

## Exact Command Executed

```powershell
.\.venv\Scripts\python.exe scripts/run_load_benchmark.py --requests 100 --concurrency 4
```

(A Locust multi-user test profile is also provided in [`tests/load/locustfile.py`](../tests/load/locustfile.py) for headless `202` async enqueue testing against staged PostgreSQL + Redis + Celery deployments.)

---

## Measured Results

| Metric | Value |
|---|---|
| Total Requests Sent | `100` |
| Concurrency | `4` worker threads |
| Total Wall Time | `17.946 s` |
| Sustained Throughput | `5.57 req/s` (full synchronous 5-agent fulfillment + DB commits) |
| HTTP 200 Responses | `100 / 100` (`0` HTTP 5xx errors) |
| Orders Dispatched | `45` |
| Orders Rejected (Out of Stock) | `55` |
| Ending `KB-MECH-RGB` Stock | `0` |
| **Inventory Oversell Count** | **`0` (`oversold = false`)** |

### End-to-End Request Latency (`POST /api/orders/process`)

| Percentile | Latency |
|---|---|
| Min | `153.76 ms` |
| Mean | `710.29 ms` |
| **p50 (Median)** | **`614.38 ms`** |
| **p95** | **`1391.06 ms`** |
| **p99** | **`2477.87 ms`** |
| Max | `4573.95 ms` |

---

## Key Observations

1. **Zero Oversell Under Contention:** Starting with `45` units of `KB-MECH-RGB` and firing `100` concurrent orders (`quantity = 1` each), exactly `45` succeeded (`DISPATCHED`), `55` transitioned deterministically to `OUT_OF_STOCK`, and final stock rested at `0`.
2. **Zero Server Errors:** All `100` requests completed with HTTP `200` and zero unhandled exceptions or HTTP `5xx` failures.
3. **Why Async `202` Exists in Production:** Full synchronous 5-agent execution with DB commits + Argon2/JWT checks takes ~614 ms median on a single worker; moving pipeline execution onto Celery + Redis decouples client checkout latency (`202 Accepted`) from multi-agent DB execution throughput.
