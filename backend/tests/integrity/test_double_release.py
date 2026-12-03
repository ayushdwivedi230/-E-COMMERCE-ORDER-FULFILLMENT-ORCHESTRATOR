import pytest
from sqlalchemy.orm import Session

from backend.app.agents.tools import release_stock_reservation
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.schemas.order_state import OrderItemState
from backend.app.services.inventory_service import InventoryService, ReservationConflictError


def _create_parent_order(db_session: Session, order_id: str) -> None:
    db_session.add(
        Order(
            id=order_id,
            customer_id="CUST-001",
            status="VALIDATED",
            shipping_address="742 Evergreen Terrace, Springfield, OR 97477, USA",
            payment_method="CREDIT_CARD",
        )
    )
    db_session.commit()


@pytest.mark.unit
def test_double_release_is_idempotent_noop(db_session: Session):
    """Releasing the same order's reservation twice must restore stock only once."""
    order_id = "ORD-DBL-RELEASE-01"
    _create_parent_order(db_session, order_id)

    prod = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    assert prod is not None
    initial_stock = prod.stock_quantity

    ok, _, _, _ = InventoryService.verify_and_reserve_stock(
        db_session, order_id, [OrderItemState(sku="KB-MECH-RGB", quantity=3)]
    )
    assert ok is True
    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity == initial_stock - 3

    # First release restores 3 units
    first = release_stock_reservation(db_session, order_id)
    assert first["released_count"] == 1
    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity == initial_stock

    # Second release must be a complete no-op (stock stays at initial_stock, not +3)
    second = release_stock_reservation(db_session, order_id)
    assert second["released_count"] == 0
    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity == initial_stock


@pytest.mark.unit
def test_committed_reservation_cannot_be_released_or_recommitted_after_release(db_session: Session):
    """COMMITTED holds cannot be released, and RELEASED holds cannot be committed."""
    order_committed = "ORD-RES-COMMIT-01"
    _create_parent_order(db_session, order_committed)
    prod = db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
    initial_stock = prod.stock_quantity

    InventoryService.verify_and_reserve_stock(
        db_session, order_committed, [OrderItemState(sku="KB-MECH-RGB", quantity=2)]
    )
    committed_count = InventoryService.commit_reservations(db_session, order_committed)
    assert committed_count == 1

    # Releasing after commit must do nothing
    released_after_commit = InventoryService.release_reservations(db_session, order_committed)
    assert released_after_commit == 0
    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "KB-MECH-RGB").first().stock_quantity == initial_stock - 2
    res_row = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == order_committed).first()
    assert res_row is not None and res_row.status == "COMMITTED"

    # Committing after release must raise ReservationConflictError
    order_released = "ORD-RES-RELEASE-02"
    _create_parent_order(db_session, order_released)
    InventoryService.verify_and_reserve_stock(
        db_session, order_released, [OrderItemState(sku="KB-MECH-RGB", quantity=1)]
    )
    assert InventoryService.release_reservations(db_session, order_released) == 1
    with pytest.raises(ReservationConflictError):
        InventoryService.commit_reservations(db_session, order_released)
