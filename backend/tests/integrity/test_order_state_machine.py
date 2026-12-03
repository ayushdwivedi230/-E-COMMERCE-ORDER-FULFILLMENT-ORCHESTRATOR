import pytest
from sqlalchemy.orm import Session

from backend.app.models.order import Order, OrderEvent
from backend.app.services.order_state_machine import (
    ALLOWED_TRANSITIONS,
    InvalidOrderTransitionError,
    OrderStatus,
    record_initial_order_event,
    transition_order_status,
)

ALL_STATUSES = list(OrderStatus)
ILLEGAL_TRANSITIONS = [
    (src, dst) for src in ALL_STATUSES for dst in ALL_STATUSES if dst not in ALLOWED_TRANSITIONS.get(src, frozenset())
]
LEGAL_TRANSITIONS = [
    (src, dst)
    for src in ALL_STATUSES
    for dst in sorted(ALLOWED_TRANSITIONS.get(src, frozenset()), key=lambda s: s.value)
]


@pytest.mark.unit
@pytest.mark.parametrize("from_status,to_status", ILLEGAL_TRANSITIONS)
def test_every_illegal_order_transition_rejected(db_session: Session, from_status: OrderStatus, to_status: OrderStatus):
    """Every illegal (from_status, to_status) pair raises InvalidOrderTransitionError with zero DB mutation."""
    order_id = f"ORD-SM-ILL-{from_status.value}-{to_status.value}"[:45]
    order = Order(
        id=order_id,
        customer_id="CUST-001",
        status=from_status.value,
        shipping_address="742 Evergreen Terrace, Springfield, OR 97477, USA",
        payment_method="CREDIT_CARD",
    )
    db_session.add(order)
    db_session.commit()

    with pytest.raises(InvalidOrderTransitionError, match="Illegal order status transition"):
        transition_order_status(db_session, order, to_status, actor="UnitTest", reason="Illegal test")

    db_session.rollback()
    persisted = db_session.query(Order).filter(Order.id == order_id).first()
    assert persisted is not None
    assert persisted.status == from_status.value
    assert db_session.query(OrderEvent).filter(OrderEvent.order_id == order_id).count() == 0


@pytest.mark.unit
@pytest.mark.parametrize("from_status,to_status", LEGAL_TRANSITIONS)
def test_every_legal_order_transition_persists_event(
    db_session: Session, from_status: OrderStatus, to_status: OrderStatus
):
    """Every legal transition updates Order.status and writes an OrderEvent row with actor and timestamp."""
    order_id = f"ORD-SM-OK-{from_status.value}-{to_status.value}"[:45]
    order = Order(
        id=order_id,
        customer_id="CUST-001",
        status=from_status.value,
        shipping_address="742 Evergreen Terrace, Springfield, OR 97477, USA",
        payment_method="CREDIT_CARD",
    )
    db_session.add(order)
    record_initial_order_event(db_session, order, actor="UnitTest", reason="Init")
    db_session.flush()

    event = transition_order_status(db_session, order, to_status, actor="UnitTest", reason="Legal transition")
    db_session.commit()

    assert order.status == to_status.value
    assert event.from_status == from_status.value
    assert event.to_status == to_status.value
    assert event.actor == "UnitTest"
    assert event.created_at is not None
