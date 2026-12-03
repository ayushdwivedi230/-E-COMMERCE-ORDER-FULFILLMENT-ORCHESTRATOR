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

### 4. Inspect Append-Only Execution Logs

```bash
# Linux / macOS
tail -n 2 logs/execution_run_log.jsonl

# Windows PowerShell
Get-Content logs/execution_run_log.jsonl -Tail 2
```

---

## 7. License

This project is licensed under the MIT License — see [LICENSE](LICENSE).
