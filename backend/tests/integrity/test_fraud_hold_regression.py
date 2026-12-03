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


@pytest.mark.integration
def test_fraud_hold_rollback_regression_with_events(db_session: Session):
    """High-risk fraud hold rolls back reserved stock, marks HELD, and records complete event timeline."""
    prod = db_session.query(Product).filter(Product.sku == "MON-4K-27").first()
    assert prod is not None
    initial_stock = prod.stock_quantity

    order_id = "ORD-REG-FRAUD-01"
    state = OrderState(
        order_id=order_id,
        customer_id="CUST-003",
        items=[OrderItemState(sku="MON-4K-27", quantity=3)],
        shipping_address=AddressState(
            street="PO Box 9999",
            city="Unknown Island",
            state="FL",
            postal_code="33040",
        ),
        payment_information=PaymentState(
            payment_method="CREDIT_CARD",
            payment_status="AUTHORIZED",
            transaction_token="tok_fraud_reg",
            billing_address=AddressState(
                street="PO Box 111",
                city="Anchorage",
                state="AK",
                postal_code="99501",
            ),
        ),
    )

    orchestrator = OrderFulfillmentOrchestrator()
    result = orchestrator.process_order_pipeline(state, db_session, simulated_failed_attempts=2)

    assert result.fraud_status == "HIGH_RISK_HELD"
    assert result.dispatch_status == "HELD"
    assert result.fraud_score >= 70
    assert result.tracking_id is None

    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "MON-4K-27").first().stock_quantity == initial_stock

    reservations = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == order_id).all()
    assert len(reservations) == 1
    assert reservations[0].status == "RELEASED"

    db_order = db_session.query(Order).filter(Order.id == order_id).first()
    assert db_order is not None
    assert db_order.status == "HELD"

    events = (
        db_session.query(OrderEvent).filter(OrderEvent.order_id == order_id).order_by(OrderEvent.created_at.asc()).all()
    )
    assert [e.to_status for e in events] == ["RECEIVED", "VALIDATED", "RESERVED", "HELD"]
