import datetime
from unittest.mock import MagicMock

import pytest
from sqlalchemy.orm import Session

from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order, OrderEvent
from backend.app.models.product import Product
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order_state import (
    AddressState,
    OrderItemState,
    OrderState,
    PaymentState,
)
from backend.app.services.inventory_service import InventoryService


@pytest.mark.integration
def test_pricing_exception_releases_stock_and_marks_order_failed(db_session: Session):
    """Fault injection: forcing PricingAgent to raise after reservation restores stock and marks Order FAILED."""
    prod = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    assert prod is not None
    initial_stock = prod.stock_quantity

    orchestrator = OrderFulfillmentOrchestrator()
    order_id = "ORD-FAULT-PRICING-01"
    state = OrderState(
        order_id=order_id,
        customer_id="CUST-001",
        items=[OrderItemState(sku="KB-MECH-RGB", quantity=3)],
        shipping_address=AddressState(
            street="742 Evergreen Terrace",
            city="Springfield",
            state="OR",
            postal_code="97477",
        ),
        payment_information=PaymentState(
            payment_method="CREDIT_CARD",
            payment_status="AUTHORIZED",
            transaction_token="tok_fault_pricing",
        ),
    )

    original_pricing = orchestrator.pricing_agent.calculate_pricing
    try:
        orchestrator.pricing_agent.calculate_pricing = MagicMock(
            side_effect=RuntimeError("Injected pricing calculation outage")
        )
        result = orchestrator.process_order_pipeline(state, db_session)
    finally:
        orchestrator.pricing_agent.calculate_pricing = original_pricing

    assert result.dispatch_status == "FAILED"
    assert "RuntimeError" in (result.hold_reason or "")

    db_session.expire_all()
    refreshed_prod = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    assert refreshed_prod is not None and refreshed_prod.stock_quantity == initial_stock

    reservations = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == order_id).all()
    assert len(reservations) == 1
    assert reservations[0].status == "RELEASED"

    db_order = db_session.query(Order).filter(Order.id == order_id).first()
    assert db_order is not None
    assert db_order.status == "FAILED"
    assert db_order.hold_reason is not None

    events = (
        db_session.query(OrderEvent).filter(OrderEvent.order_id == order_id).order_by(OrderEvent.created_at.asc()).all()
    )
    assert any(e.to_status == "FAILED" and e.actor == "OrderOrchestrator" for e in events)


@pytest.mark.integration
def test_ttl_reaper_releases_expired_reservations_and_marks_order_failed(db_session: Session):
    """Expired RESERVED holds past TTL are released atomically and incomplete orders are marked FAILED."""
    prod = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    assert prod is not None
    initial_stock = prod.stock_quantity

    order_id = "ORD-TTL-EXPIRED-01"
    db_session.add(
        Order(
            id=order_id,
            customer_id="CUST-001",
            status="RESERVED",
            shipping_address="742 Evergreen Terrace, Springfield, OR 97477, USA",
            payment_method="CREDIT_CARD",
        )
    )
    db_session.commit()

    ok, _, _, _ = InventoryService.verify_and_reserve_stock(
        db_session,
        order_id,
        [OrderItemState(sku="KB-MECH-RGB", quantity=4)],
        reservation_timeout_minutes=1,
    )
    assert ok is True

    # Age the reservation past its expiry
    res_row = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == order_id).first()
    assert res_row is not None
    res_row.expires_at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=5)
    db_session.commit()

    released_count = InventoryService.release_expired_reservations(db_session)
    assert released_count == 1

    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity == initial_stock
    assert (
        db_session.query(InventoryReservation).filter(InventoryReservation.order_id == order_id).first().status
        == "RELEASED"
    )
    assert db_session.query(Order).filter(Order.id == order_id).first().status == "FAILED"
    reaper_event = (
        db_session.query(OrderEvent)
        .filter(OrderEvent.order_id == order_id, OrderEvent.actor == "ReservationTTLReaper")
        .first()
    )
    assert reaper_event is not None and reaper_event.to_status == "FAILED"
