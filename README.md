# Order Fulfillment Orchestrator

**Author:** Ayush Dwivedi  
**Agent Framework:** Microsoft Agent Framework (`agent-framework-core` v1.26.0)  
**Backend:** Python 3.12 + FastAPI + SQLAlchemy 2.0 (PostgreSQL / SQLite)  
**Frontend:** React 19 + TypeScript + Tailwind CSS  

---

## 1. Project Overview & Agent Roster

Order Fulfillment Orchestrator is a multi-agent order processing platform that executes incoming orders through five specialised pipeline agents, a fraud-escalation hold path, and a multi-channel notification agent. Every agent inherits from Microsoft Agent Framework's `BaseAgent` and invokes plain Python functions decorated with `@tool`.

| Agent | Module | Role & Responsibilities | `@tool` Functions |
|---|---|---|---|
| **1. Validation Agent** | `backend/app/agents/validation_agent.py` | Validates customer standing, catalog SKU existence, positive quantity bounds, address completeness, and payment authorization tokens. | `validate_customer_standing`<br>`validate_catalog_and_quantities`<br>`validate_shipping_and_payment` |
| **2. Inventory Agent** | `backend/app/agents/inventory_agent.py` | Performs atomic stock verification and reservation; detects stockouts; recommends substitutes without silent alterations; proposes backorders. | `check_stock_availability`<br>`reserve_stock_atomic`<br>`release_stock_reservation` |
| **3. Fraud Check Agent** | `backend/app/agents/fraud_check_agent.py` | Retrieves customer history; computes deterministic 0–100 risk score based on velocity, prior chargebacks, and address mismatch; escalates $\ge 70$ to hold. | `retrieve_customer_history`<br>`calculate_fraud_risk_score`<br>`persist_fraud_review` |
| **4. Pricing Agent** | `backend/app/agents/pricing_agent.py` | Executes exact `Decimal` arithmetic for line subtotals, bulk volume discounts ($\ge 5$ units = 5%), coupon codes (`WELCOME10`, `SAVE20`, `FREESHIP`), sales tax (8%), and shipping. | `calculate_subtotal_and_discounts`<br>`calculate_tax_and_shipping`<br>`finalize_order_total` |
| **5. Dispatch Coordinator** | `backend/app/agents/dispatch_coordinator.py` | Verifies prior prerequisites; assigns carrier (FedEx, UPS, USPS, DHL); generates tracking ID (`TRK-XXX-XXXXXXXX`); commits inventory locks; creates shipment record. | `select_optimal_carrier`<br>`generate_tracking_and_manifest`<br>`create_shipment_record` |
| **6. Notification Agent** | `backend/app/agents/notification_agent.py` | Drafts personalized customer messages (Email + SMS) across Confirmed, Substituted, and Held outcomes in preview mode without unauthenticated transmission. | `draft_customer_notification`<br>`record_notification_log` |

---

## 2. Architecture & Design Rationale

The platform implements a **Sequential Pipeline with a Fraud-Escalation Route**:

```text
Customer Order ──> Validation ──> Inventory ──> Fraud Check ──┬──[Score < 70]──> Pricing ──> Dispatch ──> Dispatched Result
                                                              └──[Score >= 70]─> Release Stock ──> Hold Queue
```

**Key architectural guarantees:**
1. **Pre-Persistence Catalog Invariants:** Unknown, inactive, or unpriced SKUs are rejected before writing `Order` or `OrderItem` rows, and authoritative catalog IDs and `Decimal` prices overwrite client-supplied metadata.
2. **Fraud Isolation:** High-risk orders (score $\ge 70$) branch off into a human auditor review queue without stalling normal order throughput.
3. **Atomic Stock Rollback:** Inventory reservations are held during risk evaluation and automatically released if fraud review, pricing, or dispatch fails.
4. **Deterministic Financial Arithmetic:** Subtotals, discounts, tax, and shipping use Python `Decimal` (`ROUND_HALF_UP`).

---

## 3. Shared State & Prior-Order Customer Memory

- **Shared `OrderState` (`backend/app/schemas/order_state.py`):** Typed Pydantic state passed across all pipeline stages, tracking `order_id`, `customer_id`, line `items`, `shipping_address`, `payment_information`, stage statuses, monetary totals, `fraud_score`, `tracking_id`, `carrier`, `customer_notification_draft`, `agent_execution_logs`, and `tool_execution_logs`.
- **Prior-Order Memory (`backend/app/services/customer_memory.py`):** Queries `order_history` to compute historical customer trust signals (delivered orders, chargebacks/disputes, average spend, and failed payment retry velocity).

---

## 4. Correctness Guarantees

Every fulfillment claim is backed by PostgreSQL database constraints, transactional locking, and automated integrity tests under `backend/tests/integrity/`:

- **No Overselling Under Concurrency:** `InventoryService.verify_and_reserve_stock()` aggregates duplicate SKUs, acquires row locks (`SELECT ... FOR UPDATE`) in deterministic sorted SKU order to prevent deadlocks, and performs conditional SQL updates (`UPDATE products SET stock_quantity = stock_quantity - :q WHERE id = :id AND stock_quantity >= :q`) enforced alongside database `CHECK (stock_quantity >= 0)` and `UNIQUE (order_id, sku)` constraints. Verified by the 50-thread parallel PostgreSQL race test in [backend/tests/integrity/test_concurrency_postgres.py](backend/tests/integrity/test_concurrency_postgres.py).
- **Multi-SKU All-or-Nothing:** Reservations run inside a nested savepoint (`begin_nested`); if any SKU is short, zero units are deducted from any other SKU in the order (`test_multi_sku_atomicity.py`).
- **Idempotent Release (No Double-Restore):** Stock release executes a guarded SQL transition `WHERE status = 'RESERVED'` $\rightarrow$ `'RELEASED'` inside the transaction; concurrent or repeated releases are no-ops (`test_double_release.py`).
- **Explicit Order State Machine & Audit Trail:** `backend/app/services/order_state_machine.py` enforces valid transitions (`RECEIVED -> VALIDATED -> RESERVED -> FRAUD_CHECKED -> PRICED -> DISPATCHED`, plus `FAILED_VALIDATION`, `OUT_OF_STOCK`, `HELD`, `HELD_FOR_REVIEW`, `FAILED`, `CANCELLED`), rejects illegal transitions with `InvalidOrderTransitionError`, and records every transition in `order_events` (`test_order_state_machine.py`).
- **API Retry Safety (`Idempotency-Key`):** `POST /api/orders` and `POST /api/orders/process` require an `Idempotency-Key` header, store the request SHA-256 hash and response in `idempotency_records`, replay identical retries without duplicate orders/reservations, and return `409 Conflict` on payload mismatch (`test_idempotency.py`).
- **Exception Compensation & TTL Cleanup:** Unhandled errors after reservation atomically roll back, release holds, and mark the order `FAILED` (`test_fault_injection_compensation.py`). A background reaper (`InventoryService.release_expired_reservations`) reclaims holds stuck in `RESERVED` past `RESERVATION_TTL_MINUTES`.
- **Database Scope:** PostgreSQL 16 is the primary runtime and CI database. SQLite is supported **only** for quick local unit tests and is **not concurrency-safe**.

---

## 5. Failure Handling: Inventory Rollback on Fraud Hold

- **Trigger:** Customer `CUST-003` attempts a high-value purchase (`$890+`) with prior chargebacks and failed retries.
- **Execution:** Validation passes and Inventory Agent executes `reserve_stock_atomic()`, creating `RESERVED` rows.
- **Detection & Compensation:** Fraud Check Agent scores the order at **100/100 (High Risk)**. The orchestrator intercepts the hold, calls `release_stock_reservation()` to restore catalog stock and mark reservations `RELEASED`, drafts a neutral customer security notice, and records an append-only entry in `logs/execution_run_log.jsonl`.

---

## 5. Setup & Run Instructions

### Prerequisites
- Python 3.12+
- Node.js 20+ & npm
- PostgreSQL 16+ (or SQLite fallback: `sqlite:///./ecommerce.db`)

### Quick Start with `make` (Linux / macOS / WSL)

```bash
make install
make test
make run
```

### Backend Setup & Execution

```bash
# Linux / macOS
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

*Windows PowerShell:*
```powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

Swagger API Documentation: `http://localhost:8000/docs`

### Frontend Setup & Execution

```bash
cd frontend
npm ci
npm run dev -- --host 0.0.0.0
```

Operations Dashboard: `http://localhost:5173`

### Docker Compose

```bash
make docker-up
# or: docker compose up --build -d
```

---

## 6. Verification & Demonstration

### 1. Run Automated Test Suite

```bash
# Linux / macOS
pytest backend/tests -v --cov=backend/app

# Windows PowerShell
.\.venv\Scripts\pytest.exe backend/tests -v
```

### 2. Run CLI Scenario Demonstration Script

Executes all 6 core scenarios (clean dispatch, validation stop, fraud hold with stock rollback, stock shortage substitute proposal, repeat customer memory, suspicious customer memory):

```bash
# Linux / macOS
PYTHONPATH=. python scripts/demo_scenarios.py

# Windows PowerShell
$env:PYTHONPATH="."; python scripts/demo_scenarios.py
```

### 3. Run Interactive Jupyter Demo Notebook

```bash
jupyter notebook notebooks/demo_orchestrator.ipynb
```

### 4. Inspect Order Run Logs (DB & On-Demand Export)

Pipeline runs persist state transitions in `order_events`, agent telemetry in `agent_logs`, and structured JSON logs with `correlation_id` to `stdout`. Export runs to JSONL on demand with:

```bash
PYTHONPATH=. python scripts/export_run_logs.py --output exports/order_runs.jsonl
```

---

## 7. Async Processing, Outbox, Security & Safe LLM Boundaries

### Async Queue & Transactional Outbox
- `POST /api/orders` immediately persists `Order(status="RECEIVED")` + `OrderEvent`, returning **HTTP 202 Accepted** with `order_id` and `correlation_id`, then dispatches `orderflow.process_order` to Celery + Redis.
- Multi-replica Celery workers (`worker` service in `docker-compose.yml`) lock orders (`FOR UPDATE SKIP LOCKED` on PostgreSQL) and enforce DB state-machine transitions. Transient failures retry with exponential backoff (`ORDER_MAX_RETRIES`, `ORDER_RETRY_BACKOFF_SECONDS`) before transitioning to `DEAD_LETTER`.
- Customer notifications are written to `outbox` inside the same DB transaction as order state updates (`OutboxService`) and relayed idempotently into `delivered_notifications` keyed by `idempotency_key`.

### Authentication, RBAC & HTTP Hardening
- **Argon2id + JWT** access & refresh tokens (`/api/auth/register`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/me`).
- **Roles:**
  - `customer` — submit and view only their own orders (`GET /api/orders`, `GET /api/orders/{id}`).
  - `fraud_auditor` & `admin` — inspect held orders and approve (`POST /api/fraud-review/{order_id}/approve`, safely re-reserving stock before pricing & dispatch) or reject (`POST /api/fraud-review/{order_id}/reject`).
- Middleware enforces `X-Correlation-ID`, security headers (`nosniff`, `DENY`), `1 MiB` request size limit (`413`), Redis/in-memory rate limiting (`429`), explicit CORS allowlist, and fail-fast production startup if `JWT_SECRET_KEY` or `CORS_ORIGINS` are weak (`APP_ENV=production`).

### Observability
- **Health & Readiness:** `/health` (liveness) and `/ready` (verifies DB `SELECT 1` + Redis `PING`, returning `503` if degraded).
- **Metrics & Dashboards:** Prometheus metrics at `/metrics` (`orderflow_orders_total`, `orderflow_agent_execution_duration_seconds`, `orderflow_fraud_hold_rate`, `orderflow_stockout_rate`, `orderflow_order_queue_depth`), scraped by optional `prometheus` and `grafana` (`ops/grafana/dashboard.json`) services via `docker compose --profile monitoring up`.

### Deterministic Logic vs. LLM Boundaries

| Layer | Controlled By | Guarantee |
|---|---|---|
| Validation, Inventory, Stock Locks, Pricing (`Decimal`), Fraud Score (`0-100`), Hold/Approve/Reject Decision, Dispatch Routing | **100% Deterministic Python + PostgreSQL** | Zero LLM involvement; strict ACID transactions, conditional SQL stock updates, `CHECK` constraints, and rule thresholds. |
| Fraud Hold Auditor Summary & Customer Notification Drafts | **Provider-Agnostic `LLMClient`** (`fake`, `openai`, `gemini`, `anthropic`) | Optional (`ENABLE_LLM_REASONING`); all free-text is PII-scrubbed & injection-neutralized; JSON outputs strictly validated with Pydantic (`FraudHoldExplanation`, `CustomerNotificationDraft`); any contradiction, invented dollar amount, PII leak, or timeout falls back to deterministic templates. |

---

## 8. License

This project is licensed under the MIT License — see [LICENSE](LICENSE).
