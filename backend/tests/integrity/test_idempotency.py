import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy.orm import Session

from backend.app.api.orders import create_order, process_order
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.schemas.order import OrderItemInput, ProcessOrderRequest
from backend.app.schemas.order_state import AddressState, PaymentState


def _sample_request(quantity: int = 1) -> ProcessOrderRequest:
    return ProcessOrderRequest(
        customer_id="CUST-001",
        items=[OrderItemInput(sku="KB-MECH-RGB", quantity=quantity)],
        shipping_address=AddressState(
            street="742 Evergreen Terrace",
            city="Springfield",
            state="OR",
            postal_code="97477",
            country="USA",
        ),
        payment_information=PaymentState(
            payment_method="CREDIT_CARD",
            payment_status="AUTHORIZED",
            transaction_token="tok_idem_valid",
        ),
        coupon_code="WELCOME10",
    )


@pytest.mark.integration
def test_idempotency_key_required_on_post_orders(db_session: Session):
    """POST /api/orders and /api/orders/process must reject missing or blank Idempotency-Key."""
    req = _sample_request()
    with pytest.raises(HTTPException) as exc1:
        create_order(request=req, background_tasks=BackgroundTasks(), idempotency_key=None, db=db_session)
    assert exc1.value.status_code == 422

    with pytest.raises(HTTPException) as exc2:
        process_order(request=req, background_tasks=BackgroundTasks(), idempotency_key="   ", db=db_session)
    assert exc2.value.status_code == 422


@pytest.mark.integration
def test_idempotency_same_key_same_body_returns_original_without_duplicate(db_session: Session):
    """Same Idempotency-Key + identical body returns exact original response and reserves stock once."""
    initial_stock = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity

    req = _sample_request(quantity=2)
    res1 = create_order(
        request=req,
        background_tasks=BackgroundTasks(),
        idempotency_key="idem-key-replay-001",
        db=db_session,
    )
    res2 = create_order(
        request=req,
        background_tasks=BackgroundTasks(),
        idempotency_key="idem-key-replay-001",
        db=db_session,
    )

    assert res1.order_id == res2.order_id
    assert res1.tracking_id == res2.tracking_id
    assert res1.dispatch_status == "DISPATCHED"

    orders = db_session.query(Order).filter(Order.id == res1.order_id).all()
    assert len(orders) == 1

    reservations = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == res1.order_id).all()
    assert len(reservations) == 1
    assert reservations[0].quantity_reserved == 2

    db_session.expire_all()
    final_stock = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity
    assert final_stock == initial_stock - 2


@pytest.mark.integration
def test_idempotency_same_key_different_body_returns_conflict(db_session: Session):
    """Reusing an Idempotency-Key with a different payload must return HTTP 409 Conflict."""
    res1 = create_order(
        request=_sample_request(quantity=1),
        background_tasks=BackgroundTasks(),
        idempotency_key="idem-key-conflict-002",
        db=db_session,
    )
    assert res1.dispatch_status == "DISPATCHED"

    with pytest.raises(HTTPException) as exc:
        create_order(
            request=_sample_request(quantity=3),
            background_tasks=BackgroundTasks(),
            idempotency_key="idem-key-conflict-002",
            db=db_session,
        )
    assert exc.value.status_code == 409
