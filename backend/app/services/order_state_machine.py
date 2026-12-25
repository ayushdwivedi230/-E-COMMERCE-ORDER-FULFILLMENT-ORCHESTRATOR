import uuid
from enum import Enum
from typing import Dict, FrozenSet, Optional

from sqlalchemy.orm import Session

from backend.app.models.order import Order, OrderEvent


class OrderStatus(str, Enum):
    RECEIVED = "RECEIVED"
    VALIDATED = "VALIDATED"
    RESERVED = "RESERVED"
    FRAUD_CHECKED = "FRAUD_CHECKED"
    PRICED = "PRICED"
    DISPATCHED = "DISPATCHED"
    FAILED_VALIDATION = "FAILED_VALIDATION"
    OUT_OF_STOCK = "OUT_OF_STOCK"
    HELD = "HELD"
    HELD_FOR_REVIEW = "HELD_FOR_REVIEW"
    RETRYING = "RETRYING"
    DEAD_LETTER = "DEAD_LETTER"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    REJECTED_FRAUD = "REJECTED_FRAUD"


class InvalidOrderTransitionError(ValueError):
    """Raised when an order attempts an illegal state machine transition."""


ALLOWED_TRANSITIONS: Dict[OrderStatus, FrozenSet[OrderStatus]] = {
    OrderStatus.RECEIVED: frozenset(
        {
            OrderStatus.VALIDATED,
            OrderStatus.FAILED_VALIDATION,
            OrderStatus.RETRYING,
            OrderStatus.DEAD_LETTER,
            OrderStatus.FAILED,
            OrderStatus.CANCELLED,
        }
    ),
    OrderStatus.VALIDATED: frozenset(
        {
            OrderStatus.RESERVED,
            OrderStatus.OUT_OF_STOCK,
            OrderStatus.HELD,
            OrderStatus.RETRYING,
            OrderStatus.DEAD_LETTER,
            OrderStatus.FAILED,
            OrderStatus.CANCELLED,
        }
    ),
    OrderStatus.RESERVED: frozenset(
        {
            OrderStatus.FRAUD_CHECKED,
            OrderStatus.HELD,
            OrderStatus.HELD_FOR_REVIEW,
            OrderStatus.RETRYING,
            OrderStatus.DEAD_LETTER,
            OrderStatus.FAILED,
            OrderStatus.CANCELLED,
        }
    ),
    OrderStatus.FRAUD_CHECKED: frozenset(
        {
            OrderStatus.PRICED,
            OrderStatus.HELD,
            OrderStatus.HELD_FOR_REVIEW,
            OrderStatus.RETRYING,
            OrderStatus.DEAD_LETTER,
            OrderStatus.FAILED,
            OrderStatus.CANCELLED,
        }
    ),
    OrderStatus.PRICED: frozenset(
        {
            OrderStatus.DISPATCHED,
            OrderStatus.HELD,
            OrderStatus.RETRYING,
            OrderStatus.DEAD_LETTER,
            OrderStatus.FAILED,
            OrderStatus.CANCELLED,
        }
    ),
    OrderStatus.RETRYING: frozenset(
        {
            OrderStatus.VALIDATED,
            OrderStatus.RESERVED,
            OrderStatus.FRAUD_CHECKED,
            OrderStatus.PRICED,
            OrderStatus.DISPATCHED,
            OrderStatus.HELD,
            OrderStatus.OUT_OF_STOCK,
            OrderStatus.FAILED_VALIDATION,
            OrderStatus.RETRYING,
            OrderStatus.DEAD_LETTER,
            OrderStatus.FAILED,
            OrderStatus.CANCELLED,
        }
    ),
    OrderStatus.DEAD_LETTER: frozenset(),
    OrderStatus.HELD: frozenset(
        {
            OrderStatus.FRAUD_CHECKED,
            OrderStatus.PRICED,
            OrderStatus.CANCELLED,
            OrderStatus.REJECTED_FRAUD,
            OrderStatus.FAILED,
        }
    ),
    OrderStatus.HELD_FOR_REVIEW: frozenset(
        {
            OrderStatus.FRAUD_CHECKED,
            OrderStatus.PRICED,
            OrderStatus.CANCELLED,
            OrderStatus.REJECTED_FRAUD,
            OrderStatus.FAILED,
        }
    ),
    OrderStatus.OUT_OF_STOCK: frozenset(
        {
            OrderStatus.CANCELLED,
            OrderStatus.HELD,
            OrderStatus.FAILED,
        }
    ),
    OrderStatus.FAILED_VALIDATION: frozenset(),
    OrderStatus.DISPATCHED: frozenset(),
    OrderStatus.FAILED: frozenset(),
    OrderStatus.CANCELLED: frozenset(),
    OrderStatus.REJECTED_FRAUD: frozenset(),
}

TERMINAL_ORDER_STATUSES: FrozenSet[OrderStatus] = frozenset(
    {
        OrderStatus.DISPATCHED,
        OrderStatus.FAILED_VALIDATION,
        OrderStatus.DEAD_LETTER,
        OrderStatus.FAILED,
        OrderStatus.CANCELLED,
        OrderStatus.REJECTED_FRAUD,
    }
)


def validate_transition(
    from_status: str | OrderStatus, to_status: str | OrderStatus
) -> tuple[OrderStatus, OrderStatus]:
    """Validate that a transition from `from_status` to `to_status` is permitted."""
    try:
        current = from_status if isinstance(from_status, OrderStatus) else OrderStatus(from_status)
    except ValueError as exc:
        raise InvalidOrderTransitionError(f"Unknown source order status: '{from_status}'.") from exc

    try:
        target = to_status if isinstance(to_status, OrderStatus) else OrderStatus(to_status)
    except ValueError as exc:
        raise InvalidOrderTransitionError(f"Unknown target order status: '{to_status}'.") from exc

    allowed = ALLOWED_TRANSITIONS.get(current, frozenset())
    if target not in allowed:
        raise InvalidOrderTransitionError(f"Illegal order status transition: {current.value} -> {target.value}")
    return current, target


def record_initial_order_event(
    db: Session,
    order: Order,
    actor: str = "OrderOrchestrator",
    reason: Optional[str] = None,
) -> OrderEvent:
    """Persist the initial RECEIVED creation event in order_events."""
    event = OrderEvent(
        id=f"EVT-{uuid.uuid4().hex[:10].upper()}",
        order_id=order.id,
        from_status=None,
        to_status=order.status,
        actor=actor,
        reason=reason,
    )
    db.add(event)
    return event


def transition_order_status(
    db: Session,
    order: Order,
    to_status: str | OrderStatus,
    actor: str,
    reason: Optional[str] = None,
    *,
    merchant_cod_dispatch: bool = False,
) -> OrderEvent:
    """Validate an order transition, update Order.status, and persist an OrderEvent row."""
    if (
        merchant_cod_dispatch
        and order.payment_method == "CASH_ON_DELIVERY"
        and order.status == OrderStatus.RESERVED
        and to_status == OrderStatus.DISPATCHED
    ):
        current, target = OrderStatus.RESERVED, OrderStatus.DISPATCHED
    else:
        current, target = validate_transition(order.status, to_status)
    order.status = target.value
    event = OrderEvent(
        id=f"EVT-{uuid.uuid4().hex[:10].upper()}",
        order_id=order.id,
        from_status=current.value,
        to_status=target.value,
        actor=actor,
        reason=reason,
    )
    db.add(event)
    return event
