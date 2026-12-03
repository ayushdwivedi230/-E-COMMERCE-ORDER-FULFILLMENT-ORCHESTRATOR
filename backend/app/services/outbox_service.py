"""Transactional outbox service with idempotent notification consumption."""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Callable, Optional

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.database import utc_now
from backend.app.models.outbox import DeliveredNotification, OutboxEvent

logger = logging.getLogger("orderflow.outbox")


def _new_outbox_id() -> str:
    return f"OUTBOX-{uuid.uuid4().hex[:12].upper()}"


class OutboxService:
    """Writes domain events inside the order transaction and relays them reliably."""

    @staticmethod
    def enqueue_event(
        db: Session,
        event_type: str,
        aggregate_id: str,
        idempotency_key: str,
        payload: dict[str, Any],
    ) -> OutboxEvent:
        """Persist an outbox event within the caller's active database transaction."""
        existing = db.execute(
            select(OutboxEvent).where(OutboxEvent.idempotency_key == idempotency_key)
        ).scalar_one_or_none()
        if existing is not None:
            return existing

        event = OutboxEvent(
            id=_new_outbox_id(),
            event_type=event_type,
            aggregate_id=aggregate_id,
            idempotency_key=idempotency_key,
            payload=json.dumps(payload, default=str),
            status="PENDING",
            attempts=0,
        )
        db.add(event)
        db.flush()
        return event

    @staticmethod
    def publish_to_consumer(
        db: Session,
        event: OutboxEvent,
    ) -> tuple[bool, DeliveredNotification]:
        """Deliver an outbox notification to the idempotent consumer table.

        Returns (was_newly_delivered, record). Safe across crash/replay cycles:
        if the worker crashes after inserting into ``delivered_notifications``
        but before marking the outbox row ``SENT``, re-running skips duplicate
        delivery cleanly without IntegrityError poisoning the transaction.
        """
        payload: dict[str, Any] = json.loads(event.payload)
        order_id = str(payload.get("order_id") or event.aggregate_id)
        channel = str(payload.get("channel") or "EMAIL")
        recipient = str(payload.get("recipient") or "customer@example.com")
        subject = str(payload.get("subject") or f"Order {order_id} Update")
        body = str(payload.get("body") or payload.get("message") or "")

        existing = db.execute(
            select(DeliveredNotification).where(DeliveredNotification.idempotency_key == event.idempotency_key)
        ).scalar_one_or_none()
        if existing is not None:
            return False, existing

        dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"
        if dialect_name == "postgresql":
            stmt = (
                pg_insert(DeliveredNotification)
                .values(
                    idempotency_key=event.idempotency_key,
                    order_id=order_id,
                    channel=channel,
                    recipient=recipient,
                    subject=subject,
                    body=body,
                    delivered_at=utc_now(),
                )
                .on_conflict_do_nothing(index_elements=["idempotency_key"])
            )
            result = db.execute(stmt)
            record = db.execute(
                select(DeliveredNotification).where(DeliveredNotification.idempotency_key == event.idempotency_key)
            ).scalar_one()
            return bool(getattr(result, "rowcount", 0)), record

        try:
            with db.begin_nested():
                record = DeliveredNotification(
                    idempotency_key=event.idempotency_key,
                    order_id=order_id,
                    channel=channel,
                    recipient=recipient,
                    subject=subject,
                    body=body,
                    delivered_at=utc_now(),
                )
                db.add(record)
                db.flush()
            return True, record
        except IntegrityError:
            record = db.execute(
                select(DeliveredNotification).where(DeliveredNotification.idempotency_key == event.idempotency_key)
            ).scalar_one()
            return False, record

    @staticmethod
    def relay_pending_events(
        db: Session,
        batch_size: int = 50,
        transport_fn: Optional[Callable[[OutboxEvent], None]] = None,
    ) -> dict[str, int]:
        """Relay PENDING outbox events using SKIP LOCKED on PostgreSQL."""
        dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"
        query = (
            select(OutboxEvent)
            .where(OutboxEvent.status == "PENDING")
            .order_by(OutboxEvent.created_at.asc())
            .limit(batch_size)
        )
        if dialect_name == "postgresql":
            query = query.with_for_update(skip_locked=True)

        events = list(db.execute(query).scalars().all())
        stats = {"scanned": len(events), "sent": 0, "deduplicated": 0, "failed": 0}

        for event in events:
            event.attempts += 1
            try:
                was_new, _ = OutboxService.publish_to_consumer(db, event)
                if transport_fn is not None and was_new:
                    transport_fn(event)
                event.status = "SENT"
                event.published_at = utc_now()
                event.last_error = None
                if was_new:
                    stats["sent"] += 1
                else:
                    stats["deduplicated"] += 1
            except Exception as exc:
                event.last_error = str(exc)[:500]
                stats["failed"] += 1
                logger.warning(
                    "Outbox event delivery failed",
                    extra={
                        "outbox_id": event.id,
                        "event_type": event.event_type,
                        "aggregate_id": event.aggregate_id,
                        "attempts": event.attempts,
                    },
                )
        db.commit()
        return stats
