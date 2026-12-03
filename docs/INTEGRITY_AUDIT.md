# Data Integrity & Concurrency Audit

**Branch:** `feat/data-integrity`  
**Scope:** `backend/app/agents/inventory_agent.py`, `backend/app/agents/tools.py`, `backend/app/services/inventory_service.py`, `backend/app/models/`, `backend/app/orchestrator/pipeline.py`, `backend/app/api/orders.py`, `backend/app/database.py`, `backend/app/config.py`.

---

## Executive Summary

While the current codebase uses `with_for_update` in selected read queries and exposes a rollback helper, **atomic stock reservation and zero-orphan guarantees do not currently hold under concurrent requests or mid-pipeline failures**. Multiple read-modify-write races, inconsistent lock ordering, unlocked stock/reservation reads, missing database constraints, missing idempotency enforcement, and incomplete exception compensation allow overselling, deadlocks, double-releases, and orphaned reservations.

---

## Discovered Race Conditions & Integrity Gaps

### 1. Non-Atomic Check-Then-Act in `reserve_stock_atomic` (Overselling & Negative Stock)
- **Locations:**
  - `backend/app/agents/inventory_agent.py` (L59, L113)
  - `backend/app/agents/tools.py` (`reserve_stock_atomic`, L193–239)
- **Defect:**
  1. `InventoryAgent.process_inventory()` calls `check_stock_availability()` (an unlocked `SELECT`) before calling `reserve_stock_atomic()`.
  2. `reserve_stock_atomic()` calls `check_stock_availability()` *again* without row locks, then loops over items and performs `product.stock_quantity -= item.quantity` (L218) **without checking `stock_quantity >= item.quantity` after locking or executing a conditional `UPDATE ... WHERE stock_quantity >= :qty`**.
  3. Under concurrent requests, two workers pass `check_stock_availability()` simultaneously while `stock_quantity == 1`, then serialize on `FOR UPDATE` (or skip locking on SQLite) and both decrement by 1, driving `stock_quantity` to `-1` (oversold).

### 2. Multi-SKU Lock Ordering Deadlock Risk & Non-Atomic Partial Commits
- **Locations:**
  - `backend/app/agents/tools.py` (`reserve_stock_atomic`, L212–231)
  - `backend/app/services/inventory_service.py` (`verify_and_reserve_stock`, L44–53, L98–112)
- **Defect:**
  - Row locks (`with_for_update`) are acquired in arbitrary client-provided `items` order. Concurrent requests `[SKU-A, SKU-B]` and `[SKU-B, SKU-A]` can deadlock (`DeadlockDetected`).
  - `verify_and_reserve_stock` locks in pass 1 (`L48`) and re-queries *without* lock in pass 2 (`L99`), and `reserve_stock_atomic` commits inside the `@tool` itself (`L231`), mixing unit-of-work boundaries with the orchestrator.

### 3. Double-Release Stock Inflation & Non-Idempotent Releases
- **Locations:**
  - `backend/app/agents/tools.py` (`release_stock_reservation`, L246–269)
  - `backend/app/services/inventory_service.py` (`release_reservations`, L120–132)
  - `backend/app/orchestrator/pipeline.py` (L116, L133, L150, L177, L318)
- **Defect:**
  - Both `release_stock_reservation()` and `InventoryService.release_reservations()` fetch rows with `status == "RESERVED"` using an **unlocked** `SELECT`, add `res.quantity_reserved` back to `product.stock_quantity` on an **unlocked** `Product` row, and then set `res.status = "RELEASED"`.
  - If two callers invoke release concurrently (e.g., fraud rollback + exception handler, concurrent `POST /orders/{id}/reject`, or TTL reaper + request failure), both read `status == "RESERVED"` and **both restore stock**, inflating catalog inventory above truth.
  - Note: `pipeline.py` currently invokes `InventoryService.release_reservations()` at L116/L133/L150 AND *again* inside `_route_to_hold()` at L318.

### 4. Race Between Reservation Commit and Release
- **Locations:**
  - `backend/app/agents/tools.py` (`create_shipment_record`, L663–672)
  - `backend/app/services/inventory_service.py` (`commit_reservations`, L135–144)
- **Defect:**
  - Transitioning `RESERVED -> COMMITTED` uses an unlocked `SELECT ... WHERE status = 'RESERVED'` followed by ORM assignment. A concurrent release/TTL expiration can mark the reservation `RELEASED` and restore stock while dispatch simultaneously marks the order `DISPATCHED` and creates a `Shipment`.

### 5. Missing Database Integrity Constraints & Indexes
- **Locations:** `backend/app/models/product.py`, `backend/app/models/order.py`, `backend/app/models/inventory.py`, `backend/app/database.py`
- **Defects:**
  - No `CHECK (stock_quantity >= 0)` on `products.stock_quantity`.
  - No `CHECK (quantity > 0)` on `order_items.quantity`.
  - No `CHECK (quantity_reserved > 0)` on `inventory_reservations.quantity_reserved`.
  - `inventory_reservations` lacks `sku` and lacks a unique constraint on `(order_id, sku)` (or `(order_id, product_id)`), allowing duplicate reservations for the same order and SKU.
  - Missing composite/standalone indexes on `orders(created_at)` (only `status` and `customer_id` are indexed).
  - No Alembic migrations exist; schema creation relies exclusively on `Base.metadata.create_all()`.

### 6. Missing Explicit Order State Machine & Transition Audit Trail
- **Locations:** `backend/app/models/order.py`, `backend/app/orchestrator/pipeline.py`, `backend/app/api/orders.py`
- **Defect:**
  - `Order.status` is mutated via raw string literals (`PENDING`, `PROCESSING`, `HELD`, `DISPATCHED`, `REJECTED_FRAUD`) with no transition validation. Illegal transitions (e.g., `DISPATCHED -> HELD` or overriding a non-reserved order) are not rejected by domain logic.
  - There is no `order_events` table recording `(order_id, from_status, to_status, actor, reason, created_at)` for every state transition.

### 7. No API Idempotency Protection on `POST /orders` / `POST /orders/process`
- **Location:** `backend/app/api/orders.py` (L32–97)
- **Defect:**
  - Every `POST /api/orders/process` generates a brand-new `ORD-<uuid>` without requiring or storing an `Idempotency-Key`. Retrying a timed-out client request creates duplicate orders and reserves/deducts stock twice.

### 8. Incomplete Compensation & Orphaned `RESERVED` Holds
- **Locations:** `backend/app/orchestrator/pipeline.py` (L174–203), `backend/app/services/inventory_service.py`
- **Defect:**
  - If an unhandled exception occurs after stock reservation (pricing failure, dispatch failure, DB error), `except Exception` calls `db.rollback()` and sets `order_state.dispatch_status = "FAILED"`, **but does not persist `FAILED` back to the `orders` row in DB** (which was committed in `_initialize_order_record` with `status = "PROCESSING"`).
  - There is no periodic/TTL cleanup mechanism to reclaim reservations stuck in `RESERVED` past `expires_at` if a worker crashes mid-flight.

### 9. SQLite Concurrency Limitation
- **Locations:** `backend/app/config.py`, `backend/app/database.py`
- **Defect:**
  - Local config defaults to SQLite (`sqlite:///./ecommerce.db`), where row-level `SELECT ... FOR UPDATE` is a no-op and concurrent writers fail with `OperationalError: database is locked`. PostgreSQL must be the primary runtime database, with SQLite clearly scoped to quick non-concurrent unit tests.
