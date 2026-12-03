# Operations Runbook

Practical procedures for diagnosing and recovering production fulfillment issues.

---

## 1. Debugging a Stuck Order

### Symptoms
An order remains in `RECEIVED`, `VALIDATED`, `RESERVED`, or `RETRYING` beyond expected SLA (> 30 seconds).

### Investigation Steps
1. **Inspect order state and event timeline:**
   ```bash
   curl -s -H "Authorization: Bearer $ADMIN_TOKEN" https://your-api/api/orders/ORD-XXXXXXXX | jq '{status, retry_count, hold_reason, events}'
   ```
2. **Search structured JSON logs by `correlation_id` or `order_id`:**
   Look for `"order_id": "ORD-XXXXXXXX"` in API/worker logs (`stdout`). Every HTTP request logs `X-Correlation-ID`, which propagates into Celery worker tasks.
3. **Verify worker & broker readiness:**
   ```bash
   curl -fsS https://your-api/ready | jq
   celery -A backend.app.worker.celery_app inspect active
   ```
4. **Check expired inventory locks:**
   If an order crashed mid-flight after acquiring stock, the TTL reaper runs every `RESERVATION_REAPER_INTERVAL_SECONDS` (default 60s). Trigger immediately if needed:
   ```bash
   curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://your-api/api/orders/cleanup-expired-reservations
   ```

---

## 2. Replaying a `DEAD_LETTER` Order

### When Does an Order Enter `DEAD_LETTER`?
When the background Celery worker exhausts `ORDER_MAX_RETRIES` (default `3`) due to transient infrastructure failures (`OperationalError`, gateway timeout, connection drop). Any inventory reservations are automatically released on transition to `DEAD_LETTER`, and a `notification.dead_letter` event is written to the `outbox` table.

### Safe Manual Replay Procedure
1. **Confirm root cause is resolved** (e.g., database reachable, downstream service healthy) and verify catalog stock is available:
   ```bash
   curl -s https://your-api/api/products | jq '.[] | {sku, stock_quantity, is_active}'
   ```
2. **Reset order state back to `RECEIVED` inside a single SQL transaction and enqueue worker execution:**
   ```sql
   BEGIN;
   UPDATE orders
      SET status = 'RECEIVED',
          retry_count = 0,
          hold_reason = NULL,
          updated_at = NOW()
    WHERE id = 'ORD-XXXXXXXX'
      AND status = 'DEAD_LETTER';
   INSERT INTO order_events (id, order_id, from_status, to_status, actor, reason)
   VALUES ('EVT-' || substr(md5(random()::text), 1, 8), 'ORD-XXXXXXXX', 'DEAD_LETTER', 'RECEIVED', 'oncall-ops', 'Manual dead-letter replay');
   COMMIT;
   ```
3. **Trigger Celery task replay:**
   ```bash
   python -c "from backend.app.worker.tasks import process_order_async_task; process_order_async_task.delay(order_id='ORD-XXXXXXXX')"
   ```
4. **Verify completion:** Query `GET /api/orders/ORD-XXXXXXXX` and confirm `status == "DISPATCHED"` (or expected hold state) and `order_events` audit trail.

---

## 3. Outbox Backlog Recovery

1. **Inspect pending outbox rows:**
   ```sql
   SELECT status, COUNT(*), MAX(attempts) FROM outbox GROUP BY status;
   ```
2. **Inspect errors on stuck rows:**
   ```sql
   SELECT id, event_type, aggregate_id, attempts, last_error FROM outbox WHERE status = 'PENDING' ORDER BY created_at ASC LIMIT 20;
   ```
3. **Manually flush relay once downstream SMTP/webhook recovers:**
   ```bash
   python -c "from backend.app.database import SessionLocal; from backend.app.services.outbox_service import OutboxService; db = SessionLocal(); print(OutboxService.relay_pending_events(db))"
   ```

---

## 4. Database Rollback / Emergency Stop

- Run `alembic downgrade -1` only after verifying zero in-flight workers hold schema-dependent locks.
- For immediate traffic relief without schema changes, use **GitHub Actions → CD → `workflow_dispatch` (`action=rollback`)**.
