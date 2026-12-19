# Project Summary & Technical Interview Guide

## What Was Built

**OrderFlow** is a production-hardened, multi-agent e-commerce order fulfillment orchestrator built with FastAPI, SQLAlchemy 2.0, PostgreSQL 16, Celery + Redis, React 19, and TypeScript. Incoming orders flow through an orchestrated **Validation → Inventory → Fraud Check → Pricing → Dispatch → Notification** pipeline with atomic PostgreSQL stock reservations, deterministic `Decimal` financial arithmetic, explicit state-machine enforcement (`order_events`), `Idempotency-Key` request deduplication, JWT/RBAC security with a human fraud-review override flow, a transactional outbox with idempotent delivery, Prometheus/Grafana observability, strictly bounded LLM reasoning (`FakeLLMClient`, OpenAI, Gemini, Anthropic), and automated CI/CD/E2E/security workflows.

---

## Verified Project Metrics

- **Backend Automated Suite:** `380 passed, 1 skipped` (`test_concurrency_postgres.py` runs exclusively when `TEST_DATABASE_URL` points to PostgreSQL, including 20x back-to-back runs in CI) with **83.17% line coverage** across `3,190` statements (`--cov-fail-under=80` enforced in CI).
- **LLM Safety Eval Suite:** `37` deterministic offline eval test runs covering fraud explanation faithfulness, customer notification amount/PII checks, prompt-injection resistance, malformed/contradictory LLM rejection fallbacks, and provider selection.
- **Frontend Suite:** `3` Vitest unit tests (`api.test.ts`), `oxlint`, `tsc -b --noEmit`, Vite bundle build, and `2` Playwright E2E flows against Docker Compose.
- **HTTP Load Benchmark (100 concurrent requests @ 4 threads, starting stock 45):** `100 / 100` HTTP 200 (`0` 5xx), exact `45` dispatched / `55` out-of-stock (`0` remaining, zero oversell), `p50 = 614.38 ms`, `p95 = 1391.06 ms`, `p99 = 2477.87 ms`, `5.57 req/s` end-to-end synchronous fulfillment throughput.
- **Dependency Security:** `pip-audit` (`0` known vulnerabilities) and `npm audit --audit-level=high` (`0` vulnerabilities).

---

## 5 Resume Bullet Points (Verified Numbers Only)

1. Engineered a production multi-agent order fulfillment platform (**FastAPI, PostgreSQL 16, Celery, Redis, SQLAlchemy 2.0, React/TypeScript**) enforcing an explicit 15-state lifecycle machine (`order_events`) and ACID inventory saga compensation.
2. Eliminated overselling under contention using canonical SKU lock ordering (`SELECT ... FOR UPDATE`), conditional SQL stock updates, `CHECK (stock_quantity >= 0)`, and `UNIQUE (order_id, sku)` constraints—verified with **0 oversells** across both a **100-request HTTP load benchmark** (45/45 exact dispatch) and a 50-thread parallel PostgreSQL contention suite.
3. Implemented asynchronous **HTTP 202** Celery + Redis order processing with exponential backoff retries (`DEAD_LETTER` state), `Idempotency-Key` SHA-256 deduplication, and a **Transactional Outbox** (`outbox` + `delivered_notifications`) preventing duplicate/lost notifications across crash replays.
4. Secured all order and compliance APIs with **Argon2id + JWT** access/refresh tokens, role-based access control (`customer`, `fraud_auditor`, `admin`), sliding-window rate limiting, and **37 offline LLM safety evals** validating PII scrubbing, prompt-injection neutralization, and deterministic template fallbacks.
5. Built end-to-end DevSecOps pipelines across GitHub Actions (**Python 3.11/3.12 matrix**, **83.17% backend test coverage** gate, **380 passing backend tests**, Vitest, Playwright E2E on Docker Compose, `pip-audit`, `npm audit`, CodeQL, Gitleaks, GHCR pushes, Render deploy hook + live smoke test).

---

## 15 Technical Interview Questions & Model Answers

### 1. Why did you choose an orchestrated Saga with compensation instead of Two-Phase Commit (2PC)?
**Answer:** Order fulfillment includes long-running human workflows (fraud hold review) and downstream notification side effects. Holding distributed locks across a human auditor decision would block inventory rows indefinitely and reduce availability. An orchestrated Saga acquires short local PostgreSQL locks (`RESERVED`), immediately releases stock atomically on fraud holds (`RESERVED -> RELEASED`), and re-reserves stock safely if an auditor later approves the order.

### 2. How do you guarantee zero overselling when 50 customers check out the last few units simultaneously?
**Answer:** `InventoryService.verify_and_reserve_stock` aggregates duplicate SKUs per order, sorts SKUs canonically to acquire row locks (`SELECT ... FOR UPDATE`) in deterministic order (preventing AB/BA deadlocks), and runs a conditional SQL `UPDATE products SET stock_quantity = stock_quantity - :q WHERE id = :id AND stock_quantity >= :q` backed by a DB `CHECK (stock_quantity >= 0)` constraint inside a nested savepoint.

### 3. Why is deterministic SKU ordering critical in multi-item checkouts?
**Answer:** If Transaction A reserves `SKU-B` then requests `SKU-A` while Transaction B holds `SKU-A` and requests `SKU-B`, PostgreSQL detects a deadlock and aborts one transaction. Sorting requested SKUs lexicographically ensures every transaction acquires row locks in the exact same order, converting potential deadlocks into clean serialized waits.

### 4. What happens if an error occurs after reserving stock for SKU-1 when SKU-2 in the same basket is out of stock?
**Answer:** Multi-SKU reservations execute inside a `db.begin_nested()` savepoint. If any SKU has `rowcount != 1` or insufficient quantity, `_InsufficientStockRaceError` triggers an atomic rollback of that savepoint so SKU-1's stock is never decremented partially ("all-or-nothing").

### 5. How do you prevent double-restoring inventory if compensation runs twice?
**Answer:** `InventoryService.release_reservations` executes a guarded SQL update `WHERE order_id = :id AND status = 'RESERVED'` transitioning rows atomically to `'RELEASED'`, and checks `updated_rows > 0` (plus skips `COMMITTED` rows). Running compensation twice is an idempotent no-op.

### 6. Why did you store inventory reservations in a separate table with a TTL (`expires_at`) instead of just decrementing `stock_quantity`?
**Answer:** Simply decrementing `stock_quantity` loses ownership provenance—you wouldn't know which crashed order owes which units back, or risk double-restoring during recovery. `inventory_reservations` records exact per-`(order_id, sku)` `UNIQUE` ownership and status (`RESERVED` / `RELEASED` / `COMMITTED`), while a background TTL reaper (`release_expired_reservations`) reclaims stock orphaned by crashed workers past `RESERVATION_TTL_MINUTES`.

### 7. What PostgreSQL isolation level are you relying on, and why isn't SQLite sufficient for concurrency?
**Answer:** PostgreSQL `READ COMMITTED` paired with explicit `SELECT ... FOR UPDATE` row locking and conditional SQL `UPDATE` statements safely serializes contending stock updates without false lost-update anomalies. SQLite uses coarse database-wide write locks (`database is locked`) and lacks row-level `FOR UPDATE` / `SKIP LOCKED`, making SQLite suitable only for single-process tests and explicitly unsupported for concurrent workloads.

### 8. How does `Idempotency-Key` prevent duplicate charges or stock deductions on client retries?
**Answer:** Before starting fulfillment, `execute_idempotent` stores the `Idempotency-Key` and SHA-256 hash of the canonical request payload in `idempotency_records`. Replays with an identical key and hash return the cached response without executing the pipeline; reusing the same key with a different payload returns `409 Conflict`.

### 9. Explain the Transactional Outbox pattern and how you proved crash safety.
**Answer:** Notifications are inserted into `outbox` inside the **same DB transaction** that commits the `Order` status change. A worker relays `PENDING` rows (locked with `FOR UPDATE SKIP LOCKED`) into `delivered_notifications`, which enforces `UNIQUE(idempotency_key)`. Our regression test (`test_outbox_crash_between_publish_and_mark_sent_never_duplicates`) simulates a crash after `DeliveredNotification` insert before marking `outbox.status = 'SENT'`; on replay, the unique conflict / lookup skips duplicate delivery and flips the outbox row to `SENT`.

### 10. Why does `POST /api/orders` return `202 Accepted` instead of waiting synchronously?
**Answer:** In our HTTP benchmark, full synchronous 5-agent execution averaged `614.38 ms` p50 and `1391.06 ms` p95 due to multi-step DB transactions and scoring. Returning `202 Accepted` immediately persists `RECEIVED` + enqueues Celery/Redis work so clients get fast ack responses (`order_id`, `correlation_id`) and transient downstream errors can retry asynchronously with exponential backoff up to `DEAD_LETTER`.

### 11. How do multiple Celery worker replicas avoid processing the same queued order twice?
**Answer:** Workers rely on PostgreSQL rather than in-memory locks: `execute_queued_order` queries the `Order` row with `FOR UPDATE SKIP LOCKED` and checks `status in {'RECEIVED', 'RETRYING'}` guarded by `order_state_machine.py` transitions. Duplicate deliveries see `status != 'RECEIVED'/'RETRYING'` and exit idempotently (`skipped: True`).

### 12. What happens when an auditor approves a fraud-held order 2 hours later, after another customer bought the remaining stock?
**Answer:** While `HELD`, inventory locks were already returned (`RELEASED`). When `approve_held_order` calls `resume_from_approved_hold`, it invokes `verify_and_reserve_stock` to atomically reactivate/re-reserve stock first. If stock is no longer available, it raises a conflict (`409`) and keeps the order safely held instead of silently overselling.

### 13. Why do all money fields use `Decimal` instead of `float`?
**Answer:** Binary IEEE-754 floats introduce subtle rounding drift across percentage discounts (`WELCOME10`, 5% volume), tax rates (`8%`), and multi-item additions. Fixed-point `Decimal` quantized with `ROUND_HALF_UP` backed by PostgreSQL `NUMERIC(10, 2)` guarantees penny-exact invoices.

### 14. How did you bound the LLM so prompt injections cannot approve fraudulent orders or alter totals?
**Answer:** LLMs are never invoked inside validation, inventory, pricing, fraud scoring (`0–100`), or routing decisions. `LLMClient` is restricted to auditor fraud-hold summaries and notification copy: untrusted inputs are PII-scrubbed and injection-filtered in `sanitizer.py`, outputs are validated against strict Pydantic schemas (`extra="forbid"`), and any score/decision contradiction, invented dollar amount, PII leakage, or timeout immediately falls back to deterministic templates.

### 15. What would change first if traffic grew 10x from here?
**Answer:** (1) Partition hot inventory SKU rows across striped sub-buckets or move flash-sale counters to Redis Lua atomic decrements synced asynchronously to PostgreSQL; (2) enforce `READ`/`WRITE` read-replica routing for `GET /api/orders` dashboards and `/metrics`; (3) extract the Celery outbox relay into a dedicated Debezium CDC stream publishing directly to Kafka/SQS; and (4) archive `order_events` and `agent_logs` by `created_at` monthly partitions.
