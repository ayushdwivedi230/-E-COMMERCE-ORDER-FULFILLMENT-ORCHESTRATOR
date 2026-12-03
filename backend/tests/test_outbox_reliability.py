"""Tests proving transactional outbox durability and idempotent crash recovery."""

from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.models.order import Order
from backend.app.models.outbox import DeliveredNotification, OutboxEvent
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order_state import AddressState, OrderItemState, OrderState, PaymentState
from backend.app.services.outbox_service import OutboxService


@pytest.mark.integration
def test_outbox_event_persisted_atomically_with_order(db_session: Session):
    """Completed pipeline persists OutboxEvent in the same transaction as the Order state."""
    orchestrator = OrderFulfillmentOrchestrator()
    state = OrderState(
        order_id="ORD-OUTBOX-001",
        customer_id="CUST-001",
        items=[OrderItemState(sku="KB-MECH-RGB", quantity=1)],
        shipping_address=AddressState(
            street="742 Evergreen Terrace",
            city="Springfield",
            state="OR",
            postal_code="97477",
            country="USA",
        ),
        payment_information=PaymentState(payment_method="CREDIT_CARD"),
    )
    final_state = orchestrator.process_order_pipeline(state, db_session)
    assert final_state.dispatch_status == "DISPATCHED"

    events = list(
        db_session.execute(select(OutboxEvent).where(OutboxEvent.aggregate_id == "ORD-OUTBOX-001")).scalars().all()
    )
    assert len(events) == 1
    assert events[0].status == "PENDING"
    assert events[0].idempotency_key == "notif:ORD-OUTBOX-001:DISPATCHED"


@pytest.mark.integration
def test_outbox_crash_between_publish_and_mark_sent_never_duplicates(db_session: Session):
    """Crash after publishing to consumer (before outbox status=SENT) neither loses nor duplicates notification."""
    order = Order(
        id="ORD-CRASH-001",
        customer_id="CUST-001",
        status="DISPATCHED",
        shipping_address="742 Evergreen Terrace",
        payment_method="CREDIT_CARD",
    )
    db_session.add(order)
    db_session.flush()

    event = OutboxService.enqueue_event(
        db=db_session,
        event_type="notification.dispatched",
        aggregate_id="ORD-CRASH-001",
        idempotency_key="notif:ORD-CRASH-001:DISPATCHED",
        payload={
            "order_id": "ORD-CRASH-001",
            "channel": "EMAIL",
            "recipient": "alice@example.com",
            "subject": "Order Confirmed",
            "body": "Shipped safely.",
        },
    )
    db_session.commit()

    # Step 1: Consumer receives the notification, then simulate a worker crash BEFORE outbox.status = SENT commits!
    was_new, delivered = OutboxService.publish_to_consumer(db_session, event)
    assert was_new is True
    assert delivered.order_id == "ORD-CRASH-001"
    db_session.commit()

    # Verify outbox row is STILL PENDING after crash before mark-sent
    db_session.refresh(event)
    assert event.status == "PENDING"

    # Step 2: Relay restarts and retries all PENDING outbox events (tracking external transport calls)
    transport_calls: list[str] = []
    stats = OutboxService.relay_pending_events(
        db_session,
        transport_fn=lambda ev: transport_calls.append(ev.id),
    )

    assert stats["scanned"] == 1
    assert stats["sent"] == 0
    assert stats["deduplicated"] == 1
    assert transport_calls == []

    db_session.refresh(event)
    assert event.status == "SENT"

    delivered_rows = list(
        db_session.execute(select(DeliveredNotification).where(DeliveredNotification.order_id == "ORD-CRASH-001"))
        .scalars()
        .all()
    )
    assert len(delivered_rows) == 1


@pytest.mark.integration
def test_outbox_relay_records_failure_and_recovers(db_session: Session):
    """Relay records transient failure details without losing PENDING event, then succeeds."""
    order = Order(
        id="ORD-OUTBOX-RETRY",
        customer_id="CUST-001",
        status="DISPATCHED",
        shipping_address="742 Evergreen Terrace",
        payment_method="CREDIT_CARD",
    )
    db_session.add(order)
    db_session.flush()

    ev = OutboxService.enqueue_event(
        db=db_session,
        event_type="notification.dispatched",
        aggregate_id="ORD-OUTBOX-RETRY",
        idempotency_key="notif:ORD-OUTBOX-RETRY:DISPATCHED",
        payload={"order_id": "ORD-OUTBOX-RETRY", "subject": "Shipped", "body": "On the way"},
    )
    db_session.commit()

    def failing_transport(_ev: OutboxEvent) -> None:
        raise ConnectionError("SMTP broker unavailable")

    fail_stats = OutboxService.relay_pending_events(db_session, transport_fn=failing_transport)
    assert fail_stats["failed"] == 1
    db_session.refresh(ev)
    assert ev.status == "PENDING"
    assert ev.attempts == 1
    assert "SMTP broker unavailable" in (ev.last_error or "")

    # Subsequent run with healthy consumer succeeds cleanly
    ok_stats = OutboxService.relay_pending_events(db_session)
    assert ok_stats["scanned"] == 1
    assert ok_stats["deduplicated"] == 1  # Consumer row inserted during earlier attempt
    db_session.refresh(ev)
    assert ev.status == "SENT"
