# OrderFlow — Production Multi-Agent Fulfillment Architecture

OrderFlow combines a **FastAPI** control plane, **PostgreSQL** ACID inventory & state persistence, **Celery + Redis** asynchronous execution workers, a **Transactional Outbox**, **JWT/RBAC** security controls, **Prometheus/Grafana** observability, and **strictly bounded LLM explanations**.

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    UI["React 19 + TS UI<br/>(Vite / Nginx)"] -->|Bearer JWT + Idempotency-Key| MW["Security Middleware<br/>CORS • Rate Limit • 1MiB Limit • Correlation-ID"]
    MW --> API["FastAPI API<br/>202 Accepted / Sync / Fraud Queue"]

    API -->|ACID Tx: Order RECEIVED + OrderEvent| PG[(PostgreSQL 16)]
    API -->|Enqueue Task + Correlation-ID| REDIS[(Redis 7 Broker)]
    REDIS --> WORKER["Celery Worker + Beat<br/>Retries • Backoff • DLQ"]
    WORKER -->|FOR UPDATE SKIP LOCKED| PG

    subgraph PIPELINE["5-Agent Pipeline + Notification"]
        direction TB
        V["1. ValidationAgent"] --> I["2. InventoryAgent<br/>Atomic Reserve"]
        I --> F["3. FraudCheckAgent<br/>Deterministic Score 0-100"]
        F -->|Score < 70| P["4. PricingAgent<br/>Decimal Tax/Discounts"]
        P --> D["5. DispatchCoordinator<br/>Commit Stock + Shipment"]
        F -->|Score >= 70| H["Compensation Rollback<br/>Release Stock + Hold"]
        D --> N["6. NotificationAgent<br/>+ Safe LLM Draft"]
        H --> N
    end

    WORKER --> PIPELINE
    PIPELINE -->|Same Tx: OutboxEvent| PG
    WORKER -->|Relay Idempotent Delivery| OUT["delivered_notifications"]
    LLM["Provider-Agnostic LLMClient<br/>fake | openai | gemini | anthropic"] -.->|PII Scrubbed, Non-Decision Copy Only| N
    API -->|/metrics| PROM["Prometheus & Grafana"]
```

---

### Merchant storefront checkout

```mermaid
flowchart LR
    Buyer[Buyer] --> Directory[Published workspace directory]
    Directory --> Catalog[Public product projection]
    Buyer --> Checkout[Authenticated checkout]
    Directory --> Checkout
    Checkout --> Transaction[Workspace order, buyer purchase and stock reservation]
    Transaction --> History[Buyer order history]
    Merchant[Workspace owner or admin] --> Dispatch[Record carrier and tracking reference]
    Dispatch --> Transaction
```

The workspace identity database holds publication settings. The workspace schema holds products, orders, and buyer purchase records. The storefront checkout service resolves the tenant by slug. Staff routes authorize the active workspace through membership before opening its schema.

## 2. Fraud-Hold Rollback Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant API as FastAPI (/api/orders)
    participant DB as PostgreSQL (ACID)
    participant Worker as Celery Worker
    participant Inv as InventoryService
    participant Fraud as FraudCheckAgent
    participant Outbox as OutboxRelay

    Customer->>API: POST /api/orders (Idempotency-Key + JWT)
    API->>DB: INSERT orders(status=RECEIVED) + order_events
    API-->>Customer: 202 Accepted {order_id, correlation_id}

    Worker->>DB: Lock order & transition RECEIVED -> VALIDATED
    Worker->>Inv: Reserve SKU (SELECT ... FOR UPDATE + CHECK stock >= qty)
    Inv->>DB: UPDATE products SET stock = stock - q; INSERT reservation(RESERVED)
    Worker->>DB: Transition VALIDATED -> RESERVED

    Worker->>Fraud: Evaluate historical memory + risk rules
    Fraud-->>Worker: Deterministic score = 88/100 (>= 70 HOLD)

    Note over Worker,DB: Compensation Saga Rollback in Single Transaction
    Worker->>Inv: release_reservations(order_id)
    Inv->>DB: UPDATE reservation RESERVED -> RELEASED; restore stock
    Worker->>DB: Transition RESERVED -> HELD + INSERT fraud_reviews + outbox(PENDING)

    Outbox->>DB: Poll PENDING (FOR UPDATE SKIP LOCKED)
    Outbox->>DB: INSERT delivered_notifications (idempotency_key) & mark SENT
```

---

## 3. Core Architectural Invariants

1. **No Negative Inventory / Zero Oversell:** `InventoryService.verify_and_reserve_stock` sorts SKUs canonically to eliminate AB/BA deadlocks, locks rows (`SELECT ... FOR UPDATE`), and issues conditional updates (`WHERE stock_quantity >= qty`) backed by PostgreSQL `CHECK (stock_quantity >= 0)` and `UNIQUE (order_id, sku)` constraints.
2. **All-or-Nothing Multi-SKU Reservations:** Executed within a nested transaction savepoint (`begin_nested`); partial fulfillment never leaks partial deductions.
3. **Explicit State Machine:** `order_state_machine.py` permits only valid DAG transitions, rejects illegal transitions with `InvalidOrderTransitionError`, and writes immutable rows to `order_events`.
4. **Transactional Outbox Guarantee:** Notifications are persisted into `outbox` inside the same commit as state changes and consumed idempotently into `delivered_notifications`.
5. **Deterministic Financial & Fraud Engine:** All currency arithmetic (`Decimal` rounded `ROUND_HALF_UP`) and fraud risk thresholds (`< 70` vs `>= 70`) execute in pure Python/SQL. LLMs never alter totals, inventory, or approval decisions.

---

## 4. Relational Schema Overview (12 Tables)

| Table | Purpose |
|---|---|
| `customers` | Customer profile, contact details, standing (`ACTIVE`/`FLAGGED`/`BLOCKED`) |
| `products` | Authoritative catalog, SKU, `Decimal` price, stock (`CHECK >= 0`), substitute SKU |
| `orders` | Order lifecycle state, financials, retry counter, serialized async payload |
| `order_items` | Verified catalog line items bound via FK `order_items_product_id_fkey` |
| `order_events` | Immutable audit trail of every state transition (`from_status`, `to_status`, `actor`, `reason`) |
| `inventory_reservations` | Per-order SKU locks (`RESERVED`/`RELEASED`/`COMMITTED`, `UNIQUE(order_id, sku)`, TTL `expires_at`) |
| `idempotency_records` | API request deduplication (`key`, SHA-256 `payload_hash`, cached status/body) |
| `fraud_reviews` | Risk scores, rule triggers, auditor explanations, override/reject decisions |
| `shipments` | Carrier, shipping method, tracking ID, shipment status |
| `agent_logs` | Per-agent/tool telemetry records and execution timings |
| `outbox` | Transactional notification events awaiting idempotent delivery (`PENDING`/`SENT`) |
| `delivered_notifications` | Idempotent notification sink (`UNIQUE(idempotency_key)`) |
| `users` | Auth accounts with Argon2 password hashes and RBAC roles (`customer`, `fraud_auditor`, `admin`) |
