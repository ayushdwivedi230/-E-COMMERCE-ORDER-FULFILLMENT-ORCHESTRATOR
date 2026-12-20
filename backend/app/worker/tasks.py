"""Background Celery tasks for async order pipeline execution, retries, and outbox relay."""

from __future__ import annotations

import logging
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.database import SessionLocal
from backend.app.models.order import Order
from backend.app.models.workspace import Workspace
from backend.app.observability.logging import reset_correlation_id, set_correlation_id
from backend.app.observability.metrics import record_order_outcome, refresh_database_gauges
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.security.workspaces import workspace_ids, workspace_session
from backend.app.services.inventory_service import InventoryService
from backend.app.services.order_state_machine import OrderStatus, transition_order_status
from backend.app.services.outbox_service import OutboxService
from backend.app.worker.celery_app import celery_app

logger = logging.getLogger("orderflow.worker")


class TransientProcessingError(RuntimeError):
    """Raised on transient infrastructure failures eligible for exponential backoff retry."""


def execute_queued_order(
    db: Session,
    order_id: str,
    simulated_failed_attempts: int = 0,
    orchestrator: Optional[OrderFulfillmentOrchestrator] = None,
) -> dict[str, Any]:
    """Execute a queued order safely under DB locking so multi-worker replicas never double-run.

    Raises TransientProcessingError (re-raising DB OperationalError / TimeoutError / ConnectionError)
    after recording ``RETRYING`` (or transitioning to ``DEAD_LETTER`` once retries exhaust).
    """
    dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"
    stmt = select(Order).where(Order.id == order_id)
    if dialect_name == "postgresql":
        stmt = stmt.with_for_update(skip_locked=True)

    db_order = db.execute(stmt).scalar_one_or_none()
    if db_order is None:
        return {"order_id": order_id, "status": "NOT_FOUND_OR_LOCKED", "skipped": True}

    if db_order.status not in {OrderStatus.RECEIVED.value, OrderStatus.RETRYING.value}:
        return {"order_id": order_id, "status": db_order.status, "skipped": True}

    runner = orchestrator or OrderFulfillmentOrchestrator()
    order_state = runner._reconstruct_order_state(db_order)

    try:
        final_state = runner.process_order_pipeline(
            order_state=order_state,
            db=db,
            simulated_failed_attempts=simulated_failed_attempts,
            idempotency_key=db_order.idempotency_key,
            allow_queued_resume=True,
        )
        OutboxService.relay_pending_events(db)
        db.refresh(db_order)
        return {
            "order_id": order_id,
            "status": db_order.status,
            "dispatch_status": final_state.dispatch_status,
            "skipped": False,
        }
    except (TransientProcessingError, OperationalError, TimeoutError, ConnectionError) as exc:
        db.rollback()
        db_order = db.execute(select(Order).where(Order.id == order_id)).scalar_one_or_none()
        if db_order is None:
            raise
        db_order.retry_count += 1
        max_retries = max(0, int(settings.ORDER_MAX_RETRIES))
        if db_order.retry_count <= max_retries:
            if db_order.status != OrderStatus.RETRYING.value:
                transition_order_status(
                    db,
                    db_order,
                    OrderStatus.RETRYING,
                    actor="CeleryWorker",
                    reason=f"Transient failure ({db_order.retry_count}/{max_retries}): {exc}",
                )
            else:
                db_order.hold_reason = f"Retrying ({db_order.retry_count}/{max_retries}): {exc}"
            db.commit()
            refresh_database_gauges(db)
            raise TransientProcessingError(str(exc)) from exc

        InventoryService.release_reservations(db, order_id)
        transition_order_status(
            db,
            db_order,
            OrderStatus.DEAD_LETTER,
            actor="CeleryWorker",
            reason=f"Retry budget exhausted ({max_retries} attempts): {exc}",
        )
        db_order.hold_reason = f"DEAD_LETTER: Exhausted {max_retries} retries ({exc})"
        OutboxService.enqueue_event(
            db=db,
            event_type="notification.dead_letter",
            aggregate_id=db_order.id,
            idempotency_key=f"notif:{db_order.id}:DEAD_LETTER",
            payload={
                "order_id": db_order.id,
                "channel": "EMAIL",
                "recipient": db_order.customer.email if db_order.customer else "customer@example.com",
                "subject": f"Order {db_order.id} Requires Operations Attention",
                "body": f"Processing for order {db_order.id} could not complete after retries.",
            },
        )
        db.commit()
        record_order_outcome(OrderStatus.DEAD_LETTER.value, db)
        refresh_database_gauges(db)
        return {
            "order_id": order_id,
            "status": OrderStatus.DEAD_LETTER.value,
            "retries": db_order.retry_count,
            "error": str(exc),
        }


@celery_app.task(
    bind=True,
    name="orderflow.process_order",
    max_retries=10,
)
def process_order_async_task(
    self: Any,
    order_id: str,
    simulated_failed_attempts: int = 0,
    correlation_id: Optional[str] = None,
    workspace_id: str | None = None,
) -> dict[str, Any]:
    """Celery task executing the async fulfillment pipeline with exponential backoff retries."""
    token = set_correlation_id(correlation_id or f"TASK-{order_id}")
    try:
        with SessionLocal() as identity:
            if workspace_id is not None and identity.get(Workspace, workspace_id) is None:
                raise ValueError("Unknown task workspace.")
            with workspace_session(identity, workspace_id) as db:
                try:
                    return execute_queued_order(
                        db=db, order_id=order_id, simulated_failed_attempts=simulated_failed_attempts
                    )
                except TransientProcessingError as exc:
                    retry_row = db.get(Order, order_id)
                    attempt = retry_row.retry_count if retry_row is not None else 1
                    countdown = max(1, int(settings.ORDER_RETRY_BACKOFF_SECONDS)) * (2 ** max(0, attempt - 1))
                    logger.warning(
                        "Requeueing order after transient error",
                        extra={"order_id": order_id, "attempt": attempt, "countdown_seconds": countdown},
                    )
                    raise self.retry(exc=exc, countdown=countdown)
    finally:
        reset_correlation_id(token)


@celery_app.task(name="orderflow.relay_outbox")
def relay_outbox_task() -> dict[str, int]:
    """Periodic Celery task flushing PENDING outbox notifications idempotently."""
    totals: dict[str, int] = {}
    with SessionLocal() as identity:
        for workspace_id in workspace_ids(identity):
            with workspace_session(identity, workspace_id) as db:
                for key, count in OutboxService.relay_pending_events(db).items():
                    totals[key] = totals.get(key, 0) + count
    return totals


@celery_app.task(name="orderflow.reap_expired_reservations")
def reap_expired_reservations_task() -> int:
    """Periodic Celery task releasing expired inventory holds."""
    total = 0
    with SessionLocal() as identity:
        for workspace_id in workspace_ids(identity):
            with workspace_session(identity, workspace_id) as db:
                total += InventoryService.release_expired_reservations(db)
    return total
