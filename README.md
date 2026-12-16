# OrderFlow AI — Multi-Agent E-Commerce Order Fulfillment

[![CI](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/ci.yml/badge.svg)](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/codeql.yml/badge.svg)](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/codeql.yml)
[![Gitleaks](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/secret-scan.yml/badge.svg)](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/secret-scan.yml)
![Coverage](https://img.shields.io/badge/coverage-83.17%25-brightgreen)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**OrderFlow AI** is an asynchronous order fulfillment platform built with **FastAPI**, **PostgreSQL**, **Celery + Redis**, **SQLAlchemy**, and **React + TypeScript**. It uses transactional inventory reservations, a deterministic order workflow, compensating state transitions, an outbox for notifications, and a role-scoped operations console. See the [implementation progress](docs/IMPLEMENTATION_PROGRESS.md) and [technical audit](docs/TECHNICAL_AUDIT.md) for verification and remaining work.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["React 19 + TypeScript UI"] -->|JWT + Idempotency-Key| API["FastAPI Control Plane<br/>Rate Limit • 1MiB Guard • Correlation-ID"]
    API -->|POST /api/orders -> 202 Accepted| PG[(PostgreSQL 16<br/>ACID • State Machine • Outbox)]
    API -->|Dispatch Task| REDIS[(Redis 7)]
    REDIS --> WORKER["Celery Worker & Beat<br/>Retries • Backoff • DEAD_LETTER"]
    WORKER -->|FOR UPDATE SKIP LOCKED| PG

    subgraph SAGA["6-Stage Fulfillment Saga"]
        V["1. ValidationAgent"] --> I["2. InventoryAgent<br/>Atomic Reserve"]
        I --> F["3. FraudCheckAgent<br/>Deterministic Score 0-100"]
        F -->|Score < 70| P["4. PricingAgent<br/>Decimal Arithmetic"]
        P --> D["5. DispatchCoordinator<br/>Commit Stock + Shipment"]
        F -->|Score >= 70| COMP["Compensation Rollback<br/>Release Stock -> HELD"]
        D --> N["6. NotificationAgent<br/>Safe LLM Draft"]
        COMP --> N
    end

    WORKER --> SAGA
    API -->|/metrics| OBS["Prometheus & Grafana"]
```

### Fraud-Hold Rollback Path (Saga Compensation)

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant API as FastAPI (/api/orders)
    participant DB as PostgreSQL 16
    participant Worker as Celery Worker
    participant Inv as InventoryService
    participant Fraud as FraudCheckAgent
    participant Auditor as Fraud Auditor UI

    Customer->>API: POST /api/orders (Idempotency-Key)
    API->>DB: INSERT orders(RECEIVED) + order_events
    API-->>Customer: 202 Accepted {order_id, correlation_id}

    Worker->>DB: VALIDATED -> Inv.verify_and_reserve_stock()
    Inv->>DB: SELECT ... FOR UPDATE; stock -= qty; INSERT reservation(RESERVED)
    Worker->>Fraud: Evaluate prior order memory + rule score
    Fraud-->>Worker: Risk Score >= 70 (HELD)

    Note over Worker,DB: Automatic Atomic Compensation
    Worker->>Inv: release_reservations(order_id)
    Inv->>DB: UPDATE reservation RESERVED -> RELEASED; stock += qty
    Worker->>DB: Transition RESERVED -> HELD + outbox(PENDING)

    Auditor->>API: POST /api/fraud-review/{order_id}/approve
    API->>Inv: Safely re-reserve stock (or 409 if depleted)
    API->>DB: Run Pricing -> Dispatch -> COMMITTED -> DISPATCHED + Outbox
```

---

## Visual Fulfillment Command Center (Phase 7)

OrderFlow pairs its event-driven fulfillment backend with a role-aware **Visual Fulfillment Command Center** built in **React 19**, **TypeScript**, **Tailwind CSS**, **Recharts**, and **React Flow (`@xyflow/react`)**:

- **Interactive Workflow Canvas (`FulfillmentCanvas`):** Driven directly by persisted `order_events`, `agent_logs`, `fraud_reviews`, and `shipment` records — rendering executed stage paths, fraud-hold branches, retry/recovery branches, clickable stage inspectors, and role-appropriate granularity (`customer` milestone view vs `admin`/`fraud_auditor` telemetry view).
- **Role-Specific Workspaces & RBAC:** Midnight navy navigation (`admin`, `fraud_auditor`, and `customer` scopes) enforced at both UI guards and FastAPI RBAC endpoints:
  - **Admin / Operator:** Command Center Overview (`/#/dashboard`), dedicated Operations & Risk Analytics (`/#/analytics`, `/api/analytics/overview`, CSV export), Fulfillment Center Kanban/Table (`/#/fulfillment`), Visual Warehouse Inventory & Reservation Drawer (`/#/inventory`), Fraud Intelligence (`/#/fraud-review`), Customers Directory (`/#/customers`), Worker & Outbox (`/#/worker-queue`), Audit Explorer (`/#/audit-logs`), Agent Telemetry (`/#/agents`), and Operational Relationship Inspector (`/#/system-health`).
  - **Fraud Auditor:** Focused Risk & Audit workspace with Fraud Intelligence Queue, Audit Trail, Exceptions, Analytics, and Read-Only Order Inspection.
  - **Customer Storefront:** Overview (`/#/customer-overview`), Visual Hardware Catalog (`/#/catalog`), Guided 5-Step Create Order Wizard (`/#/create-order`), My Orders, Live Order Fulfillment Canvas, Notifications Center (`/#/notifications`), and Profile Settings (`/#/settings`).
- **Accessibility & Craft:** Custom logistics & category SVG illustrations (`LogisticsIllustrations.tsx`), light/dark semantic palette, `Ctrl/Cmd+K` Command Palette, and global `@media (prefers-reduced-motion: reduce)` support.

### Screenshots

| Command Center & Workflow Canvas | Operations & Risk Analytics | Fulfillment Center Kanban |
|---|---|---|
| ![Dashboard](docs/screenshots/01_dashboard.png) | ![Analytics](docs/screenshots/11_analytics.png) | ![Fulfillment Center](docs/screenshots/13_fulfillment_board.png) |

| Guided 5-Step Order Wizard | Visual Hardware Catalog | Fraud Intelligence Console |
|---|---|---|
| ![Create Order](docs/screenshots/02_create_order.png) | ![Catalog](docs/screenshots/12_catalog.png) | ![Fraud Review](docs/screenshots/07_fraud_review.png) |

| Order Lifecycle & Canvas | Customer Storefront Overview | Inventory Reservation Drawer |
|---|---|---|
| ![Order Details](docs/screenshots/08_order_details.png) | ![Customer Overview](docs/screenshots/14_customer_overview.png) | ![Inventory Drawer](docs/screenshots/04_inventory_drawer.png) |

> See [`PHASE7_REPORT.md`](PHASE7_REPORT.md) for the complete architecture walkthrough, Web Vitals measurements, responsive viewport matrix, and verification summary.

---

## Key Features & Tech Stack

- **Async Orchestrated Saga:** `POST /api/orders` returns `202 Accepted` immediately; Celery + Redis workers execute `Validation → Inventory → Fraud → Pricing → Dispatch → Notification` with exponential backoff retries and `DEAD_LETTER` exhaustion handling.
- **Zero-Oversell Inventory Engine:** Canonical sorted `SELECT ... FOR UPDATE`, conditional `UPDATE ... WHERE stock_quantity >= :qty`, DB `CHECK (stock_quantity >= 0)` constraints, `UNIQUE (order_id, sku)` reservations, and a TTL reaper (`RESERVATION_TTL_MINUTES`).
- **Transactional Outbox:** Notification events persist into `outbox` inside the same transaction as order state changes and relay idempotently into `delivered_notifications` (`FOR UPDATE SKIP LOCKED`).
- **Security & RBAC:** Argon2id password hashing, JWT access + refresh tokens, role gates (`customer` own orders only, `fraud_auditor`, `admin`), `/api/fraud-review` approve/reject workflow, `1 MiB` request size limit, sliding-window rate limiter, strict CORS allowlist, and fail-fast production secret validation.
- **Observability:** Structured JSON logging with propagated `X-Correlation-ID`, `/health`, `/ready` (`503` if DB/Redis unavailable), Prometheus `/metrics`, and pre-built Grafana dashboard (`ops/grafana/dashboard.json`).
- **Stack:** Python 3.11 / 3.12 · FastAPI · SQLAlchemy 2.0 · Alembic · PostgreSQL 16 · Celery 5 · Redis 7 · Prometheus · Grafana · React 19 · TypeScript · Tailwind CSS · Vite.

---

## Quick Start (`docker compose up`)

```bash
git clone https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR.git
cd -E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR
docker compose up -d --build
```

Services started:
- **Frontend Dashboard:** `http://localhost:5173`
- **Backend API & Swagger:** `http://localhost:8000` (`http://localhost:8000/docs`)
- **Health / Readiness / Metrics:** `/health`, `/ready`, `/metrics`
- **Optional Monitoring Stack (Prometheus + Grafana):** `docker compose --profile monitoring up -d`

### Local Development Setup

```bash
python3.12 -m venv .venv
source .venv/bin/activate   # Windows: .\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
alembic upgrade head
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

Frontend dev server:
```bash
cd frontend && npm ci && npm run dev -- --host 0.0.0.0
```

---

## Environment Variables

| Variable | Default (`.env.example`) | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql+psycopg2://...` | Primary PostgreSQL connection URL (SQLite for quick unit tests only) |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis broker/backend & rate-limit store |
| `APP_ENV` | `development` | `development`, `test`, or `production` (enforces secret/CORS startup validation) |
| `JWT_SECRET_KEY` | dev key (`>=32` chars in prod) | HS256 signing secret for access/refresh JWTs |
| `CORS_ORIGINS` | `http://localhost:5173,...` | Comma-separated origin allowlist (`*` rejected in `production`) |
| `CELERY_TASK_ALWAYS_EAGER` | `false` | Run Celery tasks inline in tests/local debug |
| `ORDER_MAX_RETRIES` | `3` | Retry budget before transitioning to `DEAD_LETTER` |
| `RATE_LIMIT_PER_MINUTE` | `120` | Sliding-window request limit per client IP |
| `ENABLE_LLM_REASONING` | `true` | Enables safe LLM copy/summaries (always falls back to templates on failure) |
| `LLM_PROVIDER` | `fake` | Provider selector: `fake \| openai \| gemini \| anthropic` |
| `MODEL_NAME` | `gpt-4o-mini` | Model identifier when external LLM provider is active |

---

## API Overview

Full OpenAPI-generated reference: **[`docs/API.md`](docs/API.md)**

| Endpoint | Method | Role | Description |
|---|---|---|---|
| `/api/auth/register` & `/login` & `/refresh` | `POST` | Public | Argon2 authentication & JWT rotation |
| `/api/orders` | `POST` | Auth (`Idempotency-Key`) | Returns `202 Accepted` + `order_id` and queues Celery worker |
| `/api/orders/process` | `POST` | Auth (`Idempotency-Key`) | Synchronous pipeline execution (`200 OrderState`) |
| `/api/orders` | `GET` | Auth | Paginated, filterable, sorted list (`customer` scoped to own orders) |
| `/api/orders/{order_id}` | `GET` | Auth | Order state, line items, agent telemetry, shipment, and `order_events` timeline |
| `/api/fraud-review/queue` | `GET` | `fraud_auditor`, `admin` | Held fraud orders + risk breakdowns |
| `/api/fraud-review/{order_id}/approve` | `POST` | `fraud_auditor`, `admin` | Safely re-reserves stock and resumes Pricing → Dispatch |
| `/api/fraud-review/{order_id}/reject` | `POST` | `fraud_auditor`, `admin` | Marks `REJECTED_FRAUD`, releases stock, enqueues outbox event |
| `/api/analytics/overview` | `GET` | `fraud_auditor`, `admin` | Real SQL aggregations (`summary`, `daily_trends`, `stage_durations`, top SKUs, latency & failure buckets) |
| `/health`, `/ready`, `/metrics` | `GET` | Public | Liveness, DB+Redis readiness, Prometheus metrics |

Seeded local accounts (`seed_data.py`): `admin@orderflow.local` (`AdminPassword123!`), `auditor@orderflow.local` (`AuditorPassword123!`), `customer@orderflow.local` (`CustomerPassword123!`).

---

## Deterministic Logic vs. LLM Boundaries

| Layer | Controlled By | Guarantee |
|---|---|---|
| Validation, Inventory Locks, Pricing (`Decimal`), Fraud Score (`0–100`), Hold/Approve/Reject Decision, Dispatch Routing | **100% Deterministic Python + PostgreSQL** | Zero LLM involvement; strict ACID transactions, conditional SQL stock updates, `CHECK` constraints, and rule thresholds |
| Fraud Hold Auditor Summary & Customer Notification Drafts | **Provider-Agnostic `LLMClient`** (`fake \| openai \| gemini \| anthropic`) | Inputs PII-scrubbed & prompt-injection sanitized; outputs validated against strict Pydantic schemas (`extra="forbid"`); contradictions, hallucinated amounts, PII leaks, or timeouts fall back to deterministic templates |

---

## Design Decisions & Trade-Offs

- **Saga Compensation over Two-Phase Commit (2PC) ([ADR-0001](docs/adr/0001-saga-compensation-vs-2pc.md)):** Fraud reviews require minutes or hours of human judgment. Saga compensation releases stock (`RESERVED -> RELEASED`) immediately instead of pinning locks across distributed transactions, re-reserving atomically upon approval.
- **Canonical Row Locks + Conditional Updates over Optimistic Retries ([ADR-0002](docs/adr/0002-atomic-inventory-locks-over-optimistic-retries.md)):** Sorted SKU `SELECT ... FOR UPDATE` locks eliminate AB/BA deadlocks while keeping stock counts strictly `>= 0`; avoids retry storms at typical checkout contention.
- **Transactional Outbox over Direct Notification Calls ([ADR-0003](docs/adr/0003-transactional-outbox-for-notifications.md)):** Writing `OutboxEvent` inside the order commit eliminates dual-write notification loss, while `delivered_notifications` (`UNIQUE(idempotency_key)`) makes worker crashes before mark-sent idempotent.
- **Fixed-Point `Decimal` over Binary `float` ([ADR-0004](docs/adr/0004-decimal-arithmetic-over-floating-point.md)):** Prevents IEEE-754 rounding drift on discounts, taxes, and invoices (`ROUND_HALF_UP`).
- **What Would Change at 10x Scale:** Stripe hot flash-sale SKUs into sharded inventory counters or Redis atomic Lua reservations synced to PostgreSQL; route read-heavy dashboard queries to PostgreSQL read replicas; partition `order_events` and `agent_logs` monthly; replace Celery outbox polling with Debezium CDC streaming into Kafka.

---

## Testing, Benchmarks & Further Reading

- **Backend Tests (`384 passed, 1 skipped` locally; Postgres concurrency test runs in CI):** `pytest backend/tests -q` (CI runs `--cov=backend/app --cov-fail-under=80`)
- **LLM Safety Evals (`37` cases):** `pytest backend/tests/evals -v`
- **PostgreSQL 50-Thread Contention:** `TEST_DATABASE_URL=postgresql://... pytest backend/tests/integrity/test_concurrency_postgres.py -m concurrency`
- **Frontend Unit Tests (`12 passed`):** `cd frontend && npm test`
- **Playwright E2E (`3 passed`):** `cd tests/e2e && npx playwright test`
- **Load Benchmark & Measured Numbers:** [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) (`python scripts/run_load_benchmark.py --requests 100 --concurrency 4`)
- **Operations & Architecture Docs:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) · [`docs/RUNBOOK.md`](docs/RUNBOOK.md) · [`docs/PROJECT_SUMMARY.md`](docs/PROJECT_SUMMARY.md) · [`docs/REPO_SETUP.md`](docs/REPO_SETUP.md)

## License

Licensed under the [MIT License](LICENSE).
