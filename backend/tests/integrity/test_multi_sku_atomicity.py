import pytest
from sqlalchemy.orm import Session

from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order_state import (
    AddressState,
    OrderItemState,
    OrderState,
    PaymentState,
)


@pytest.mark.integration
@pytest.mark.parametrize("reverse_order", [False, True])
def test_multi_sku_shortage_leaves_all_other_skus_untouched(db_session: Session, reverse_order: bool):
    """
    If SKU B has insufficient stock in a multi-SKU order, SKU A's stock must remain completely
    untouched and zero InventoryReservation rows may be persisted (all-or-nothing).
    """
    sku_a = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    sku_b = db_session.query(Product).filter(Product.sku == "AUD-NC-HD7").first()
    assert sku_a is not None and sku_b is not None
    initial_a = sku_a.stock_quantity
    initial_b = sku_b.stock_quantity

    items = [
        OrderItemState(sku="KB-MECH-RGB", quantity=2),
        OrderItemState(sku="AUD-NC-HD7", quantity=initial_b + 5),
    ]
    if reverse_order:
        items = list(reversed(items))

    order_id = f"ORD-MULTI-ALLORNOTHING-{'REV' if reverse_order else 'FWD'}"
    state = OrderState(
        order_id=order_id,
        customer_id="CUST-001",
        items=items,
        shipping_address=AddressState(
            street="742 Evergreen Terrace",
            city="Springfield",
            state="OR",
            postal_code="97477",
        ),
        payment_information=PaymentState(
            payment_method="CREDIT_CARD",
            payment_status="AUTHORIZED",
            transaction_token="tok_multi_test",
        ),
    )

    orchestrator = OrderFulfillmentOrchestrator()
    result = orchestrator.process_order_pipeline(state, db_session)

    assert result.dispatch_status == "HELD"
    assert result.inventory_status in ("INSUFFICIENT_STOCK", "BACKORDER_PROPOSED", "SUBSTITUTE_RECOMMENDED")

    db_session.expire_all()
    refreshed_a = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    refreshed_b = db_session.query(Product).filter(Product.sku == "AUD-NC-HD7").first()
    assert refreshed_a is not None and refreshed_a.stock_quantity == initial_a
    assert refreshed_b is not None and refreshed_b.stock_quantity == initial_b

    reservations = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == order_id).all()
    assert len(reservations) == 0

    db_order = db_session.query(Order).filter(Order.id == order_id).first()
    assert db_order is not None
    assert db_order.status == "OUT_OF_STOCK"
